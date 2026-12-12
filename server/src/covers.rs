use base64::{Engine, engine::general_purpose::STANDARD};
use image::{ImageFormat, ImageReader, Limits};
use std::io::Cursor;

pub fn validate(cover: Option<&str>) -> Result<(), String> {
    let Some(cover) = cover else { return Ok(()) };
    if cover.starts_with("https://") {
        return match url::Url::parse(cover) {
            Ok(url)
                if cover.len() <= 4096
                    && url.host_str().is_some()
                    && url.username().is_empty()
                    && url.password().is_none() =>
            {
                Ok(())
            }
            _ => Err("Titelbild: ungültige HTTPS-URL.".into()),
        };
    }
    let invalid = || {
        "Titelbild: gültige HTTPS-URL oder PNG-, JPEG-, WebP-Bild erforderlich (maximal 1024 Pixel und 512 KiB).".to_string()
    };
    let (header, encoded) = cover.split_once(',').ok_or_else(invalid)?;
    let format = match header {
        "data:image/png;base64" => ImageFormat::Png,
        "data:image/jpeg;base64" => ImageFormat::Jpeg,
        "data:image/webp;base64" => ImageFormat::WebP,
        _ => return Err(invalid()),
    };
    if encoded.len() > (512 * 1024usize).div_ceil(3) * 4 {
        return Err(invalid());
    }
    let bytes = STANDARD.decode(encoded).map_err(|_| invalid())?;
    if bytes.len() > 512 * 1024 || image::guess_format(&bytes).ok() != Some(format) {
        return Err(invalid());
    }
    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    let mut limits = Limits::default();
    limits.max_image_width = Some(1024);
    limits.max_image_height = Some(1024);
    limits.max_alloc = Some(32 * 1024 * 1024);
    reader.limits(limits);
    let image = reader.decode().map_err(|_| invalid())?;
    if image.width() == 0 || image.height() == 0 {
        return Err(invalid());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn png(width: u32, height: u32) -> String {
        let mut bytes = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(width, height)
            .write_to(&mut bytes, ImageFormat::Png)
            .unwrap();
        format!(
            "data:image/png;base64,{}",
            STANDARD.encode(bytes.into_inner())
        )
    }
    #[test]
    fn validates_actual_images_and_limits() {
        assert!(validate(None).is_ok());
        assert!(validate(Some("https://images.example.org/cover.webp")).is_ok());
        assert!(validate(Some(&png(1024, 512))).is_ok());
        assert!(validate(Some(&png(32, 1024))).is_ok());
        assert!(validate(Some(&png(1025, 1))).is_err());
        for invalid in [
            "http://example.org/a.png",
            "javascript:alert(1)",
            "https://user:password@example.org/a",
            "data:image/svg+xml;base64,PHN2Zy8+",
            "data:image/png;base64,bm90LWFuLWltYWdl",
            "data:image/png;base64,!",
        ] {
            assert!(validate(Some(invalid)).is_err(), "{invalid}");
        }
        assert!(validate(Some(&png(1, 1).replace("image/png", "image/jpeg"))).is_err());
        assert!(
            validate(Some(&format!(
                "data:image/png;base64,{}",
                "A".repeat(700_000)
            )))
            .is_err()
        );
    }
}
