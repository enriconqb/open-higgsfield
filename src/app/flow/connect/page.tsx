import type { Metadata } from "next";
import { Inter } from "next/font/google";

import { AuthShell } from "@/openhiggsfield/auth-shell";
import { FlowConnectPanel } from "@/openhiggsfield/flow-connect-panel";

import "@/openhiggsfield/openhiggsfield.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-ohf-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Connect Google Flow",
  alternates: { canonical: "/flow/connect" },
  robots: { index: false, follow: false },
};

export default function FlowConnectPage() {
  return (
    <AuthShell fontClassName={inter.variable} title="Connect Google Flow" wide>
      <FlowConnectPanel />
    </AuthShell>
  );
}
