use axum::{
    body::Body,
    extract::Path,
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use rust_embed::RustEmbed;

#[derive(RustEmbed)]
#[folder = "$OUT_DIR/web/"]
struct Panel;

pub async fn index() -> Response {
    serve("index.html")
}

pub async fn asset(Path(name): Path<String>) -> Response {
    let mut response = serve(&format!("assets/{name}"));
    // Vite fingerprints each asset. A new build references new URLs from index.html.
    if response.status().is_success() {
        response.headers_mut().insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=31536000, immutable"),
        );
    }
    response
}

fn serve(path: &str) -> Response {
    let Some(file) = Panel::get(path) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let content_type = mime_guess::from_path(path).first_or_octet_stream();
    let mut response = Response::new(Body::from(file.data));
    if let Ok(value) = HeaderValue::from_str(content_type.as_ref()) {
        response.headers_mut().insert(header::CONTENT_TYPE, value);
    }
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn built_assets_are_available_with_long_term_caching() {
        let html = Panel::get("index.html").unwrap();
        let markup = std::str::from_utf8(&html.data).unwrap();
        let mut has_script = false;
        for path in Panel::iter().filter(|path| path.starts_with("assets/")) {
            let name = path.strip_prefix("assets/").unwrap();
            let response = asset(Path(name.to_owned())).await;
            assert_eq!(response.status(), StatusCode::OK);
            assert!(
                response.headers()[header::CACHE_CONTROL]
                    .to_str()
                    .unwrap()
                    .contains("immutable")
            );
            has_script |= name.ends_with(".js") && markup.contains(name);
        }
        assert!(has_script, "index.html must reference an embedded script");
        let missing = asset(Path("missing.js".into())).await;
        assert_eq!(missing.status(), StatusCode::NOT_FOUND);
        assert!(!missing.headers().contains_key(header::CACHE_CONTROL));
    }
}
