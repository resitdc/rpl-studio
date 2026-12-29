use std::collections::HashMap;
use std::time::{Duration, Instant};

use reqwest::Method;

use crate::core::error::{AppError, AppResult};
use crate::features::http_client::models::{HttpSendRequest, HttpSendResponse};

const HTTP_TIMEOUT_SECS: u64 = 30;
const MAX_RESPONSE_BYTES: usize = 10 * 1024 * 1024; // 10 MB guard

pub async fn send_http_request(req: &HttpSendRequest) -> AppResult<HttpSendResponse> {
    let url = req.url.trim();
    if url.is_empty() {
        return Err(AppError::InvalidInput("URL tidak boleh kosong.".into()));
    }
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err(AppError::InvalidInput(
            "URL harus diawali dengan http:// atau https://.".into(),
        ));
    }

    let method = Method::from_bytes(req.method.trim().to_uppercase().as_bytes())
        .map_err(|_| AppError::InvalidInput(format!("HTTP method tidak valid: {}", req.method)))?;

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(HTTP_TIMEOUT_SECS))
        .user_agent("RPL-Studio-HTTP/6.0")
        .build()
        .map_err(|e| AppError::Internal(format!("Gagal membuat HTTP client: {e}")))?;

    let mut builder = client.request(method, url);
    let mut has_content_type = false;

    for kv in &req.headers {
        let key = kv.key.trim();
        if key.is_empty() {
            continue;
        }
        if key.eq_ignore_ascii_case("content-type") {
            has_content_type = true;
        }
        builder = builder.header(key, kv.value.as_str());
    }

    match req.body_type.as_str() {
        "json" => {
            if !has_content_type {
                builder = builder.header("Content-Type", "application/json");
            }
            builder = builder.body(req.raw_body.clone());
        }
        "form-data" => {
            let encoded = encode_form_urlencoded(&req.form_fields);
            if !has_content_type {
                builder = builder.header("Content-Type", "application/x-www-form-urlencoded");
            }
            builder = builder.body(encoded);
        }
        _ => {}
    }

    let started = Instant::now();
    let mut response = builder
        .send()
        .await
        .map_err(|e| AppError::ExecutionFailed(format!("Request gagal: {e}")))?;

    let status_code = response.status().as_u16();
    let status_text = response
        .status()
        .canonical_reason()
        .unwrap_or("")
        .to_string();

    let mut headers: HashMap<String, String> = HashMap::new();
    let mut content_type_is_json = false;
    for (k, v) in response.headers() {
        if let Ok(val) = v.to_str() {
            let key = k.as_str().to_string();
            if key.eq_ignore_ascii_case("content-type") && val.to_lowercase().contains("json") {
                content_type_is_json = true;
            }
            let sep = if key.eq_ignore_ascii_case("set-cookie") {
                "\n"
            } else {
                ", "
            };
            headers
                .entry(key)
                .and_modify(|existing| {
                    existing.push_str(sep);
                    existing.push_str(val);
                })
                .or_insert_with(|| val.to_string());
        }
    }

    // Stream response chunks up to MAX_RESPONSE_BYTES so huge payloads never OOM the app
    let mut raw_bytes: Vec<u8> = Vec::new();
    let mut truncated = false;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| AppError::ExecutionFailed(format!("Gagal membaca response: {e}")))?
    {
        if raw_bytes.len() >= MAX_RESPONSE_BYTES {
            truncated = true;
            break;
        }
        let remaining = MAX_RESPONSE_BYTES - raw_bytes.len();
        if chunk.len() > remaining {
            raw_bytes.extend_from_slice(&chunk[..remaining]);
            truncated = true;
            break;
        }
        raw_bytes.extend_from_slice(&chunk);
    }

    let duration_ms = started.elapsed().as_millis() as u64;
    let size_bytes = raw_bytes.len();

    let mut raw_text = String::from_utf8_lossy(&raw_bytes).into_owned();
    if truncated {
        raw_text.push_str("\n\n...[Response dipotong karena melebihi 10 MB]");
    }

    let (body, is_json) = match serde_json::from_str::<serde_json::Value>(&raw_text) {
        Ok(val) => match serde_json::to_string_pretty(&val) {
            Ok(pretty) => (pretty, true),
            Err(_) => (raw_text, content_type_is_json),
        },
        Err(_) => (raw_text, content_type_is_json),
    };

    Ok(HttpSendResponse {
        status_code,
        status_text,
        duration_ms,
        size_bytes,
        headers,
        body,
        is_json,
    })
}

fn encode_form_urlencoded(fields: &[crate::features::http_client::models::HttpKeyValue]) -> String {
    let mut parts = Vec::new();
    for kv in fields {
        let key = kv.key.trim();
        if key.is_empty() {
            continue;
        }
        parts.push(format!("{}={}", percent_encode(key), percent_encode(&kv.value)));
    }
    parts.join("&")
}

fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for &b in input.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else if b == b' ' {
            out.push('+');
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::http_client::models::HttpKeyValue;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn send_http_request_executes_post_json_and_pretty_prints_response() {
        tauri::async_runtime::block_on(async {
            let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            let port = listener.local_addr().unwrap().port();

            let server = tokio::spawn(async move {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).await.unwrap();
                let req = String::from_utf8_lossy(&buf[..n]).into_owned();
                assert!(req.starts_with("POST /items HTTP/1.1"));
                assert!(req.to_lowercase().contains("x-test: hello"));

                let json_body = r#"{"ok":true,"count":42}"#;
                let resp = format!(
                    "HTTP/1.1 201 Created\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    json_body.len(),
                    json_body
                );
                stream.write_all(resp.as_bytes()).await.unwrap();
                stream.flush().await.unwrap();
            });

            let res = send_http_request(&HttpSendRequest {
                method: "POST".into(),
                url: format!("http://127.0.0.1:{port}/items"),
                headers: vec![HttpKeyValue {
                    key: "X-Test".into(),
                    value: "hello".into(),
                }],
                body_type: "json".into(),
                raw_body: r#"{"name":"kopi"}"#.into(),
                form_fields: vec![],
            })
            .await
            .unwrap();

            server.await.unwrap();

            assert_eq!(res.status_code, 201);
            assert!(res.is_json);
            assert!(res.body.contains("\"count\": 42"));
            assert!(res.size_bytes > 0);
        });
    }

    #[test]
    fn send_http_request_rejects_invalid_scheme() {
        tauri::async_runtime::block_on(async {
            let err = send_http_request(&HttpSendRequest {
                method: "GET".into(),
                url: "ftp://example.com".into(),
                headers: vec![],
                body_type: "none".into(),
                raw_body: String::new(),
                form_fields: vec![],
            })
            .await;
            assert!(err.is_err());
        });
    }
}
