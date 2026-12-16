import { ImageResponse } from "next/og";
import { OgFrame } from "@/components/og-frame";
import { messages } from "@/lib/messages";

const og = messages().og;
export const alt = og.homeAlt;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    <OgFrame title={og.homeTitle} kicker={og.homeKicker} />,
    { ...size },
  );
}
