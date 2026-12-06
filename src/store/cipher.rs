use ring::{
    aead::{AES_256_GCM, Aad, LessSafeKey, NONCE_LEN, Nonce, UnboundKey},
    rand::{SecureRandom, SystemRandom},
};
use std::io;

const HEADER: &[u8] = b"DEWDROP\x01";
const KEY: &[u8; 32] = include_bytes!("../../build/local-data.key");

fn cipher() -> LessSafeKey {
    LessSafeKey::new(UnboundKey::new(&AES_256_GCM, KEY).expect("32-byte AES key"))
}

pub(super) fn seal(mut payload: Vec<u8>) -> io::Result<Vec<u8>> {
    let mut nonce = [0; NONCE_LEN];
    SystemRandom::new()
        .fill(&mut nonce)
        .map_err(|_| io::Error::other("无法生成加密随机数"))?;
    cipher()
        .seal_in_place_append_tag(
            Nonce::assume_unique_for_key(nonce),
            Aad::from(HEADER),
            &mut payload,
        )
        .map_err(|_| io::Error::other("无法加密设置"))?;
    Ok([HEADER, &nonce, &payload].concat())
}

pub(super) fn open(file: &mut [u8]) -> io::Result<&[u8]> {
    let invalid = || {
        io::Error::new(
            io::ErrorKind::InvalidData,
            "加密设置格式有误、文件损坏或版本密钥不匹配",
        )
    };
    if !file.starts_with(HEADER) {
        return Err(invalid());
    }
    let body = &mut file[HEADER.len()..];
    let (nonce, ciphertext) = body.split_at_mut_checked(NONCE_LEN).ok_or_else(invalid)?;
    let nonce = Nonce::try_assume_unique_for_key(nonce).map_err(|_| invalid())?;
    cipher()
        .open_in_place(nonce, Aad::from(HEADER), ciphertext)
        .map(|plaintext| &*plaintext)
        .map_err(|_| invalid())
}
