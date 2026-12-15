import type { Metadata } from "next";
import SharedJourneyView from "./shared-journey-view";

export const metadata: Metadata = {
  title: "分享行程｜路網",
  robots: { index: false, follow: false },
};

export default function SharePage() {
  return <SharedJourneyView />;
}
