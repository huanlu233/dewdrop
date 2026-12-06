#[path = "build/notices.rs"]
mod notices;

fn windows_icon() -> Result<(), Box<dyn std::error::Error>> {
    use resvg::{tiny_skia, usvg};
    use std::{env, fs::File, path::PathBuf};

    let svg = "ui/assets/mark.svg";
    println!("cargo:rerun-if-changed={svg}");
    let tree = usvg::Tree::from_data(&std::fs::read(svg)?, &usvg::Options::default())?;
    let mut icon = ico::IconDir::new(ico::ResourceType::Icon);
    for size in [16, 20, 24, 32, 40, 48, 64, 96, 128, 256] {
        let mut pixmap = tiny_skia::Pixmap::new(size, size).unwrap();
        let scale = size as f32 / tree.size().width();
        resvg::render(
            &tree,
            tiny_skia::Transform::from_scale(scale, scale),
            &mut pixmap.as_mut(),
        );
        let rgba = pixmap
            .pixels()
            .iter()
            .flat_map(|p| {
                let c = p.demultiply();
                [c.red(), c.green(), c.blue(), c.alpha()]
            })
            .collect();
        icon.add_entry(ico::IconDirEntry::encode(&ico::IconImage::from_rgba_data(
            size, size, rgba,
        ))?);
    }
    let path = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("dewdrop.ico");
    icon.write(File::create(&path)?)?;
    winresource::WindowsResource::new()
        .set_icon(path.to_str().unwrap())
        .compile_for("dewdrop")?;
    Ok(())
}

fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        windows_icon().expect("embed the DewDrop application icon");
    }
    notices::generate();
    slint_build::compile("ui/home.slint").expect("compile DewDrop UI");
}
