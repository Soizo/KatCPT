/** Images inside a message bubble at their natural pixel size.
 *
 * Native image parts (and image-typed file parts) and markdown images share
 * PixelImage: the frame shrink-wraps the image (`w-fit max-w-full`) and the
 * `<img>` keeps `w-auto` so small images are never stretched to the column
 * width, while wide images still fit inside `max-w-full`. Click opens the
 * shared Image.Zoom viewer. Running and content-filter image parts keep the
 * stock Image placeholder cards. */

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ImageMessagePartComponent } from "@assistant-ui/react";
import { Image } from "@/components/assistant-ui/elements/image";
import { cn } from "@/lib/utils";

export function PixelImage({
  src,
  alt,
  title,
  className,
  children,
}: {
  src: string;
  alt?: string | undefined;
  title?: string | undefined;
  className?: string | undefined;
  children?: ReactNode;
}) {
  return (
    <Image.Root size="full" className={cn("w-fit max-w-full", className)}>
      <Image.Zoom src={src} alt={alt}>
        <Image.Preview
          src={src}
          alt={alt}
          title={title}
          containerClassName="min-h-0 w-fit max-w-full"
          className="w-auto max-w-full"
        />
      </Image.Zoom>
      {children}
    </Image.Root>
  );
}

export const MessageImage: ImageMessagePartComponent = (part) => {
  const { t } = useTranslation();
  if (
    part.status?.type === "running" ||
    (part.status?.type === "incomplete" &&
      part.status.reason === "content-filter")
  ) {
    return <Image {...part} />;
  }
  return (
    <PixelImage src={part.image} alt={part.filename || t("image.content")}>
      <Image.Filename>{part.filename}</Image.Filename>
    </PixelImage>
  );
};
