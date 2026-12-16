import { messages } from "@/lib/messages";

export function OgFrame({ title, kicker }: { title: string; kicker: string }) {
  return (
    <div
      style={{
        width: "1200px",
        height: "630px",
        display: "flex",
        background: "#EEF2F6",
        padding: "28px",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          width: "100%",
          border: "4px solid #12161C",
          padding: "48px 56px",
          color: "#12161C",
        }}
      >
        <div style={{ display: "flex", fontSize: 22, letterSpacing: 3, color: "#5C6775" }}>{kicker}</div>
        <div style={{ display: "flex", fontSize: 68, lineHeight: 1.05, color: "#003399" }}>{title}</div>
        <div style={{ display: "flex", fontSize: 28 }}>{messages().og.host}</div>
      </div>
    </div>
  );
}
