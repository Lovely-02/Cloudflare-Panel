use std::{fs, io::ErrorKind, path::Path};

use anyhow::{Context, Result, ensure};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chacha20poly1305::{
    XChaCha20Poly1305, XNonce,
    aead::{Aead, KeyInit, Payload},
};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

use crate::config::{Config, write_private};

const CUSTOM_ADMIN_PREFIX: &str = "argon2id:v1:";
const ADMIN_PREFIX: &str = "sha256:v1:";
const CLOUDFLARE_PREFIX: &str = "xchacha20poly1305:v1:";
const CLOUDFLARE_CONTEXT: &[u8] = b"ddns-rs cloudflare_token v1";

pub fn set_admin(path: &Path) -> Result<String> {
    let _lock = lock_configuration(path)?;
    Config::read_or_create(path)?;
    generate_admin(path).map(|(token, _)| token)
}

pub fn rotate_admin(
    path: &Path,
    expected_hash: &str,
    custom: Option<String>,
) -> Result<Option<(String, String)>> {
    let _lock = lock_configuration(path)?;
    if Config::read_or_create(path)?.admin_token != expected_hash {
        return Ok(None);
    }
    let Some(token) = custom else {
        return generate_admin(path).map(Some);
    };
    ensure!(valid_custom_admin(&token), "管理员密钥格式无效");
    let salt = random_bytes::<16>()?;
    let hash = custom_admin_digest(&token, &salt)?;
    let stored = format!(
        "{CUSTOM_ADMIN_PREFIX}{}:{}",
        URL_SAFE_NO_PAD.encode(salt),
        URL_SAFE_NO_PAD.encode(hash)
    );
    Config::save_fields(path, &[("admin_token", stored.as_str().into())])?;
    Ok(Some((token, stored)))
}

pub fn load_for_startup(path: &Path) -> Result<Config> {
    let _lock = lock_configuration(path)?;
    let mut config = Config::read_or_create(path)?;
    config.validate()?;
    ensure!(
        !config.admin_token.is_empty(),
        "请先在交互式终端运行 set-admin 初始化管理员密钥"
    );
    Ok(config)
}

fn generate_admin(path: &Path) -> Result<(String, String)> {
    let token = URL_SAFE_NO_PAD.encode(random_bytes::<32>()?);
    let hash = URL_SAFE_NO_PAD.encode(Sha256::digest(token.as_bytes()));
    let stored = format!("{ADMIN_PREFIX}{hash}");
    Config::save_fields(path, &[("admin_token", stored.as_str().into())])?;
    Ok((token, stored))
}

pub fn valid_admin_hash(stored: &str) -> bool {
    admin_hash(stored).is_some() || custom_admin_hash(stored).is_some()
}

pub fn valid_custom_admin(token: &str) -> bool {
    (16..=128).contains(&token.len()) && token.bytes().all(|byte| byte.is_ascii_graphic())
}

pub fn verify_admin(stored: &str, token: &str) -> bool {
    if let Some((salt, expected)) = custom_admin_hash(stored) {
        return valid_custom_admin(token)
            && custom_admin_digest(token, &salt)
                .is_ok_and(|actual| bool::from(expected.ct_eq(&actual)));
    }
    if token.len() != 43
        || !token
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
    {
        return false;
    }
    admin_hash(stored)
        .is_some_and(|expected| bool::from(expected.ct_eq(Sha256::digest(token).as_slice())))
}

fn admin_hash(stored: &str) -> Option<[u8; 32]> {
    URL_SAFE_NO_PAD
        .decode(stored.strip_prefix(ADMIN_PREFIX)?)
        .ok()?
        .try_into()
        .ok()
}

fn custom_admin_hash(stored: &str) -> Option<([u8; 16], [u8; 32])> {
    let (salt, hash) = stored.strip_prefix(CUSTOM_ADMIN_PREFIX)?.split_once(':')?;
    Some((
        URL_SAFE_NO_PAD.decode(salt).ok()?.try_into().ok()?,
        URL_SAFE_NO_PAD.decode(hash).ok()?.try_into().ok()?,
    ))
}

fn custom_admin_digest(token: &str, salt: &[u8; 16]) -> Result<[u8; 32]> {
    let params = Params::new(19_456, 2, 1, Some(32))
        .map_err(|error| anyhow::anyhow!("管理员密钥哈希参数无效: {error}"))?;
    let mut hash = [0; 32];
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(token.as_bytes(), salt, &mut hash)
        .map_err(|error| anyhow::anyhow!("无法计算管理员密钥哈希: {error}"))?;
    Ok(hash)
}

pub fn set_cloudflare(path: &Path, key_path: &Path) -> Result<()> {
    let token = rpassword::prompt_password("Cloudflare API Token（输入不会显示）: ")?;
    save_cloudflare(path, key_path, token.trim(), None)?;
    Ok(())
}

pub fn save_cloudflare(
    path: &Path,
    key_path: &Path,
    token: &str,
    setup: Option<(&str, &[String])>,
) -> Result<bool> {
    ensure!(
        valid_cloudflare_token(token),
        "Cloudflare API Token 格式无效"
    );
    let _lock = lock_configuration(path)?;
    let config = Config::read_or_create(path)?;
    if setup.is_some() && config.cloudflare_ready() {
        return Ok(false);
    }
    let mut fields = vec![(
        "cloudflare_token",
        encrypt_for_config(path, key_path, token)?.into(),
    )];
    if let Some((zone_id, domains)) = setup {
        let domains = domains
            .iter()
            .map(String::as_str)
            .collect::<toml_edit::Array>();
        fields.extend([("zone_id", zone_id.into()), ("domains", domains.into())]);
    }
    Config::save_fields(path, &fields)?;
    Ok(true)
}

pub fn save_settings(
    path: &Path,
    key_path: &Path,
    expected: &Config,
    mut config: Config,
    new_token: Option<&str>,
) -> Result<bool> {
    let _lock = lock_configuration(path)?;
    if Config::read_or_create(path)? != *expected {
        return Ok(false);
    }
    if let Some(token) = new_token {
        config.cloudflare_token = encrypt_for_config(path, key_path, token)?;
    }
    config.save_settings(path)?;
    Ok(true)
}

fn encrypt_for_config(path: &Path, key_path: &Path, token: &str) -> Result<String> {
    ensure!(
        !key_path.exists() || !same_file_path(path, key_path),
        "配置与加密密钥必须放在不同的文件"
    );
    let key = match load_key(key_path) {
        Ok(key) => key,
        Err(error)
            if error
                .downcast_ref::<std::io::Error>()
                .is_some_and(|io| io.kind() == ErrorKind::NotFound) =>
        {
            let key = random_bytes::<32>()?;
            write_private(key_path, &key, false).context("无法生成 Cloudflare 加密密钥文件")?;
            key
        }
        Err(error) => return Err(error),
    };
    encrypt_cloudflare(token, &key)
}

pub fn decrypt_cloudflare(stored: &str, key_path: &Path) -> Result<String> {
    let key = load_key(key_path)?;
    decrypt(stored, &key)
}

pub fn is_encrypted(stored: &str) -> bool {
    stored.starts_with(CLOUDFLARE_PREFIX)
}

fn encrypt_cloudflare(token: &str, key: &[u8; 32]) -> Result<String> {
    let nonce = random_bytes::<24>()?;
    let cipher = XChaCha20Poly1305::new(key.into());
    let ciphertext = cipher
        .encrypt(
            XNonce::from_slice(&nonce),
            Payload {
                msg: token.as_bytes(),
                aad: CLOUDFLARE_CONTEXT,
            },
        )
        .map_err(|_| anyhow::anyhow!("Cloudflare 令牌加密失败"))?;
    let body = [nonce.as_slice(), ciphertext.as_slice()].concat();
    Ok(format!(
        "{CLOUDFLARE_PREFIX}{}",
        URL_SAFE_NO_PAD.encode(body)
    ))
}

fn decrypt(stored: &str, key: &[u8; 32]) -> Result<String> {
    let body = URL_SAFE_NO_PAD
        .decode(
            stored
                .strip_prefix(CLOUDFLARE_PREFIX)
                .context("Cloudflare 令牌缺少加密标记")?,
        )
        .context("Cloudflare 令牌密文格式无效")?;
    let (nonce, ciphertext) = body
        .split_at_checked(24)
        .context("Cloudflare 令牌密文过短")?;
    let cipher = XChaCha20Poly1305::new(key.into());
    let token = cipher
        .decrypt(
            XNonce::from_slice(nonce),
            Payload {
                msg: ciphertext,
                aad: CLOUDFLARE_CONTEXT,
            },
        )
        .map_err(|_| anyhow::anyhow!("Cloudflare 令牌解密失败，请检查密钥文件"))?;
    let token = String::from_utf8(token).map_err(|_| anyhow::anyhow!("Cloudflare 令牌格式无效"))?;
    ensure!(valid_cloudflare_token(&token), "Cloudflare 令牌格式无效");
    Ok(token)
}

pub fn valid_cloudflare_token(token: &str) -> bool {
    !token.is_empty()
        && token.len() <= 256
        && token
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
}

fn load_key(path: &Path) -> Result<[u8; 32]> {
    let file = fs::File::open(path).context("无法读取 Cloudflare 加密密钥文件")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let metadata = file.metadata()?;
        ensure!(
            metadata.is_file() && metadata.permissions().mode() & 0o077 == 0,
            "Cloudflare 加密密钥文件须为常规文件且权限为 0600 或更严格"
        );
    }
    use std::io::Read;
    let mut bytes = Vec::new();
    file.take(33).read_to_end(&mut bytes)?;
    bytes
        .try_into()
        .map_err(|_| anyhow::anyhow!("Cloudflare 加密密钥文件长度必须为 32 字节"))
}

fn lock_configuration(path: &Path) -> Result<fs::File> {
    let mut lock_path = path.as_os_str().to_os_string();
    lock_path.push(".lock");
    let lock = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(lock_path)
        .context("无法打开配置锁")?;
    lock.lock().context("无法锁定配置")?;
    Ok(lock)
}

fn same_file_path(first: &Path, second: &Path) -> bool {
    fs::canonicalize(first).ok() == fs::canonicalize(second).ok()
}

fn random_bytes<const N: usize>() -> Result<[u8; N]> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|_| anyhow::anyhow!("无法获取系统随机数据"))?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::{load_for_startup, set_admin, verify_admin};
    use crate::config::Config;

    #[test]
    fn startup_requires_explicit_admin_initialization() -> anyhow::Result<()> {
        let temp = tempfile::tempdir()?;
        let path = temp.path().join("config.toml");

        assert!(load_for_startup(&path).is_err());
        assert!(Config::read_or_create(&path)?.admin_token.is_empty());

        let token = set_admin(&path)?;
        assert!(verify_admin(&load_for_startup(&path)?.admin_token, &token));
        Ok(())
    }
}
