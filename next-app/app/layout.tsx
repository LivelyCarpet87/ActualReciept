import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import '@mantine/core/styles.css';
import { MantineProvider } from '@mantine/core';

// Self-hosted latin subsets: docker builds run without access to
// fonts.googleapis.com, and next/font/google would fail the build there.
const geistSans = localFont({
  src: "./fonts/geist-latin.woff2",
  variable: "--font-geist-sans",
  weight: "100 900",
});

const geistMono = localFont({
  src: "./fonts/geist-mono-latin.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
});

/** Actual-Budget-like look: teal primary, gray canvas, compact tables. */
const theme = {
  primaryColor: 'teal',
  fontFamily: 'var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif',
  fontFamilyMonospace: 'var(--font-geist-mono), ui-monospace, monospace',
  components: {
    Table: { defaultProps: { size: 'sm' } },
  },
};

export const metadata: Metadata = {
  title: "ActualReciept",
  description: "Upload receipts, parse them with a vision model, approve and import into Actual Budget",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <MantineProvider theme={theme}>{children}</MantineProvider>
      </body>
    </html>
  );
}
