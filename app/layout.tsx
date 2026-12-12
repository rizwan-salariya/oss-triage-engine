import "./globals.css";
export const metadata = { title: "OSS Triage Engine", description: "Detect, draft, and approve responses to open-source repo friction" };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (<html lang="en"><body>{children}</body></html>);
}
