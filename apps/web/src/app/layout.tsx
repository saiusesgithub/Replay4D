import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Replay4D Workstation",
  description: "Interactive time-aware 3D semantic and spatial reconstruction workstation.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
