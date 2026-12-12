export const MAX_COVER_BYTES = 512 * 1024;
export function coverDimensions(width: number, height: number) {
  const scale = Math.min(1, 1024 / Math.max(width, height));
  return [
    Math.max(1, Math.round(width * scale)),
    Math.max(1, Math.round(height * scale)),
  ];
}
export async function resizeCover(file: File): Promise<string> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type))
    throw new Error("Bitte ein PNG-, JPEG- oder WebP-Bild auswählen.");
  if (file.size > 10 * 1024 * 1024)
    throw new Error("Die Bilddatei darf höchstens 10 MiB groß sein.");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const [width, height] = coverDimensions(
      image.naturalWidth,
      image.naturalHeight,
    );
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Bildverarbeitung ist nicht verfügbar.");
    context.drawImage(image, 0, 0, width, height);
    for (const type of ["image/webp", "image/jpeg"]) {
      if (type === "image/jpeg") {
        context.fillStyle = "white";
        context.fillRect(0, 0, width, height);
        context.drawImage(image, 0, 0, width, height);
      }
      for (const quality of [0.85, 0.7, 0.55, 0.4]) {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, type, quality),
        );
        if (!blob || blob.type !== type) break;
        if (blob.size > MAX_COVER_BYTES) continue;
        return await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = () =>
            reject(new Error("Bild konnte nicht gelesen werden."));
          reader.readAsDataURL(blob);
        });
      }
    }
    throw new Error(
      "Das Bild lässt sich nicht auf 512 KiB verkleinern. Bitte ein anderes Bild auswählen.",
    );
  } catch (error) {
    if (error instanceof Error && error.name !== "EncodingError") throw error;
    throw new Error(
      "Das Bild konnte nicht gelesen werden. Bitte eine andere Datei auswählen.",
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
