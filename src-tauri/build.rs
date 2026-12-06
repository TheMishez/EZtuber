// Embeds every premade avatar in assets/premades/ into the binary (works offline,
// nothing to install). Generates $OUT_DIR/premades.rs, included by store.rs.
use std::{env, fs, path::Path};

fn main() {
    let manifest = env::var("CARGO_MANIFEST_DIR").unwrap();
    let root = Path::new(&manifest).join("..").join("assets").join("premades");
    println!("cargo:rerun-if-changed={}", root.display());

    let mut dirs: Vec<_> = fs::read_dir(&root)
        .expect("assets/premades missing")
        .flatten()
        .filter(|e| e.path().is_dir())
        .collect();
    dirs.sort_by_key(|e| e.file_name());

    let mut out = String::from("pub const PREMADES: &[(&str, &[(&str, &[u8])])] = &[\n");
    for d in dirs {
        let slug = d.file_name().to_string_lossy().into_owned();
        out += &format!("    ({slug:?}, &[\n");
        let mut files: Vec<_> = fs::read_dir(d.path()).unwrap().flatten().filter(|f| f.path().is_file()).collect();
        files.sort_by_key(|f| f.file_name());
        for f in files {
            let name = f.file_name().to_string_lossy().into_owned();
            let path = f.path().to_string_lossy().into_owned();
            out += &format!("        ({name:?}, include_bytes!({path:?})),\n");
        }
        out += "    ]),\n";
    }
    out += "];\n";
    let index = root.join("index.json").to_string_lossy().into_owned();
    out += &format!("pub const PREMADE_INDEX: &str = include_str!({index:?});\n");
    fs::write(Path::new(&env::var("OUT_DIR").unwrap()).join("premades.rs"), out).unwrap();

    tauri_build::build()
}
