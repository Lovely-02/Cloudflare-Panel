use std::{env, error::Error, fs, process::Command};

fn main() -> Result<(), Box<dyn Error>> {
    for input in [
        "web/package.json",
        "web/package-lock.json",
        "web/tsconfig.json",
        "web/vite.config.ts",
        "web/index.html",
        "web/favicon.ico",
        "web/src",
    ] {
        println!("cargo:rerun-if-changed={input}");
    }

    let installed = fs::metadata("web/node_modules/.package-lock.json")
        .and_then(|file| file.modified())
        .ok();
    let package = fs::metadata("web/package.json")?.modified()?;
    let lock = fs::metadata("web/package-lock.json")?.modified()?;
    if installed.is_none_or(|time| time < package.max(lock)) {
        npm(&["ci", "--no-audit", "--no-fund"])?;
    }

    // Keep Cargo profiles independent of each other and of manual Vite builds.
    let out_dir = format!("{}/web", env::var("OUT_DIR")?);
    npm(&["run", "build", "--", "--outDir", &out_dir, "--emptyOutDir"])
}

fn npm(args: &[&str]) -> Result<(), Box<dyn Error>> {
    let program = if cfg!(windows) { "npm.cmd" } else { "npm" };
    let status = Command::new(program)
        .current_dir("web")
        .args(args)
        .status()
        .map_err(|error| format!("Unable to run npm. Install Node.js 24 and npm: {error}"))?;
    if !status.success() {
        return Err(format!("npm {} failed with {status}", args.join(" ")).into());
    }
    Ok(())
}
