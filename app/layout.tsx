import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Shortly — URL shortener",
  description: "A Docker-powered URL shortener.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
