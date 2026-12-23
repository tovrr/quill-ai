import { socialImage, socialImageSize } from "@/lib/social-image";

export const size = socialImageSize;
export const contentType = "image/png";

export default function OpenGraphImage() {
  return socialImage();
}
