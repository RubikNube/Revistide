import ImagePreview from "./ImagePreview";
import { useState } from "react";
export default function CoverImage({ src }: { src?: string | null }) {
  const [failed, setFailed] = useState(false);
  return src && !failed ? (
    <ImagePreview
      className="collection-cover"
      src={src}
      alt="Titelbild"
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  ) : null;
}
