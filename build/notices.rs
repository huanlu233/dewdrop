use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet},
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

fn cargo(args: &[&str]) -> String {
    let out = Command::new(env::var_os("CARGO").unwrap())
        .args(args)
        .output()
        .expect("run Cargo");
    assert!(
        out.status.success(),
        "cargo {}: {}",
        args.join(" "),
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8(out.stdout).expect("Cargo UTF-8 output")
}

fn watch(path: &Path) {
    println!("cargo:rerun-if-changed={}", path.display());
}

fn notice_files(dir: &Path, declared: Option<&str>) -> BTreeSet<PathBuf> {
    let mut files = BTreeSet::new();
    for item in fs::read_dir(dir).unwrap() {
        let p = item.unwrap().path();
        let name = p
            .file_name()
            .unwrap()
            .to_string_lossy()
            .to_ascii_uppercase();
        if !["LICENSE", "LICENCE", "COPYING", "NOTICE", "UNLICENSE"]
            .iter()
            .any(|prefix| name.starts_with(prefix))
        {
            continue;
        }
        if p.is_file() {
            files.insert(p);
        } else if p.is_dir() {
            watch(&p);
            for child in fs::read_dir(p).unwrap() {
                let sub = child.unwrap().path();
                if sub.is_file() {
                    files.insert(sub);
                }
            }
        }
    }
    if let Some(name) = declared {
        files.insert(dir.join(name));
    }
    files
}

pub fn generate() {
    let target = env::var("TARGET").unwrap();
    let manifest = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("Cargo.toml");
    watch(&manifest);
    watch(Path::new("build/notices.rs"));
    watch(Path::new("build.rs"));
    let workspace: Value = serde_json::from_str(&cargo(&[
        "metadata",
        "--no-deps",
        "--format-version",
        "1",
        "--locked",
        "--offline",
    ]))
    .unwrap();
    watch(&Path::new(workspace["workspace_root"].as_str().unwrap()).join("Cargo.toml"));
    watch(&Path::new(workspace["workspace_root"].as_str().unwrap()).join("Cargo.lock"));
    let project = workspace["packages"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| Path::new(p["manifest_path"].as_str().unwrap()) == manifest)
        .expect("root package");
    let features = project["features"]
        .as_object()
        .unwrap()
        .keys()
        .filter(|f| {
            env::var_os(format!(
                "CARGO_FEATURE_{}",
                f.replace('-', "_").to_ascii_uppercase()
            ))
            .is_some()
        })
        .cloned()
        .collect::<Vec<_>>()
        .join(",");
    // Metadata locates path, Git and registry packages; the tree selects only runtime edges.
    let mut metadata = vec![
        "metadata",
        "--format-version",
        "1",
        "--locked",
        "--offline",
        "--filter-platform",
        &target,
        "--no-default-features",
    ];
    if !features.is_empty() {
        metadata.extend(["--features", &features]);
    }
    let meta: Value = serde_json::from_str(&cargo(&metadata)).unwrap();
    let packages = meta["packages"].as_array().unwrap();
    let mut args = vec![
        "tree",
        "--locked",
        "--offline",
        "--target",
        &target,
        "-p",
        project["id"].as_str().unwrap(),
        "--prefix",
        "none",
        "-e",
        "normal,no-proc-macro",
        "--no-default-features",
        "-f",
        "{p}",
    ];
    if !features.is_empty() {
        args.extend(["--features", &features]);
    }
    let tree = cargo(&args);
    let mut entries = Vec::new();
    let mut texts: Vec<String> = Vec::new();
    let mut indices = BTreeMap::new();
    let rows: BTreeSet<_> = tree
        .lines()
        .skip(1)
        .map(|s| s.trim_end_matches(" (*)"))
        .collect();
    for row in rows {
        let (name, rest) = row.split_once(" v").expect("package name and version");
        let (version, source) = rest
            .split_once(" (")
            .map_or((rest, None), |(v, s)| (v, s.strip_suffix(')')));
        let candidates: Vec<_> = packages
            .iter()
            .filter(|p| p["name"] == name && p["version"] == version)
            .collect();
        let p = match candidates.as_slice() {
            [p] => *p,
            _ => candidates
                .into_iter()
                .find(|p| {
                    source.is_some_and(|s| {
                        Path::new(p["manifest_path"].as_str().unwrap()).parent()
                            == Some(Path::new(s))
                            || p["source"].as_str().is_some_and(|url| {
                                url.trim_start_matches("git+")
                                    .starts_with(s.split('#').next().unwrap_or(s))
                            })
                    })
                })
                .unwrap_or_else(|| panic!("cannot resolve license source of {row}")),
        };
        let toml = Path::new(p["manifest_path"].as_str().unwrap());
        watch(toml);
        let mut refs = Vec::new();
        for path in notice_files(toml.parent().unwrap(), p["license_file"].as_str()) {
            watch(&path);
            let bytes = fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
            let body = String::from_utf8_lossy(&bytes)
                .replace("\r\n", "\n")
                .trim_start_matches('\u{feff}')
                .trim()
                .to_owned();
            let id = *indices.entry(body.clone()).or_insert_with(|| {
                texts.push(body);
                texts.len() - 1
            });
            if !refs.contains(&id) {
                refs.push(id);
            }
        }
        entries.push(
            json!({"name":name,"version":version,"license":p["license"].as_str().unwrap_or(
            if refs.is_empty() { "未声明许可证" } else { "见随附许可文件" }),"texts":refs}),
        );
    }
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("dependency-notices.json");
    fs::write(
        out,
        serde_json::to_vec(&json!({"entries":entries,"texts":texts})).unwrap(),
    )
    .unwrap();
}
