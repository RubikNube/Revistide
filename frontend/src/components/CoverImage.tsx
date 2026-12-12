import { useState } from "react";
export default function CoverImage({ src }: { src?: string | null }) {
  const [failed, setFailed] = useState(false);
  return src && !failed ? (
    <img
      className="collection-cover"
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  ) : null;
}
