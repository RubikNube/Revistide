import { useRef, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";

type PreviewProps = Pick<
  ComponentProps<"img">,
  "className" | "loading" | "referrerPolicy" | "onLoad" | "onError"
> & { src: string; alt: string };

function showPreview(dialog: HTMLDialogElement | null) {
  dialog?.showModal();
}

export default function ImagePreview({
  src,
  alt,
  referrerPolicy,
  ...props
}: PreviewProps) {
  const thumbnail = useRef<HTMLImageElement>(null);
  const [aspectRatio, setAspectRatio] = useState<number | null>(null);
  return (
    <>
      <button
        type="button"
        className="image-preview"
        aria-haspopup="dialog"
        aria-label={`${alt} vergrößern`}
        onClick={() => {
          const image = thumbnail.current;
          if (image?.naturalHeight)
            setAspectRatio(image.naturalWidth / image.naturalHeight);
        }}
      >
        <img
          ref={thumbnail}
          {...props}
          src={src}
          alt={alt}
          referrerPolicy={referrerPolicy}
        />
      </button>
      {aspectRatio !== null &&
        createPortal(
          <dialog
            ref={showPreview}
            className="image-dialog"
            aria-label={alt}
            // React propagates cancel through portals to the cover editor.
            onCancel={(event) => event.stopPropagation()}
            onClose={() => setAspectRatio(null)}
            onClick={(event) => {
              if (event.target === event.currentTarget)
                event.currentTarget.close();
            }}
          >
            <button
              type="button"
              aria-label="Bild schließen"
              onClick={(event) =>
                event.currentTarget.closest("dialog")?.close()
              }
            >
              ×
            </button>
            <img
              src={src}
              alt={alt}
              referrerPolicy={referrerPolicy}
              style={{
                width: `min(90vw, var(--preview-height) * ${aspectRatio})`,
              }}
            />
          </dialog>,
          document.body,
        )}
    </>
  );
}
