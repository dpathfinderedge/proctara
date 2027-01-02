import { Information } from "@/components/marketing/policies";
export const metadata = {
  title: "Privacy overview | Proctara",
  robots: { index: false },
};
export default function Privacy() {
  return (
    <Information
      title="Privacy overview"
      sections={[
        [
          "Trying the sample",
          "The sample answer stays in your browser. It is cleared when you reload the page. The sample does not activate your camera.",
        ],
        [
          "Requesting a demo",
          "The form collects your email address, what you are interested in and an approximate learner count to respond to your inquiry. Short-lived request limits use protected identifiers derived from your email address and network address.",
        ],
        [
          "Using a workspace",
          "Proctara stores account and membership information, assessment responses, grades and activity records. Access depends on your role and the organization you are working in.",
        ],
        [
          "Monitored assessments",
          "Check the exam notice before starting. Depending on the exam, browser events and permitted webcam snapshots may be recorded for review. A flag alone does not establish misconduct.",
        ],
        [
          "Questions about an exam",
          "Ask your training organization about its monitoring choices, evidence retention and access to your records. Do not send exam answers or evidence through the demo form.",
        ],
      ]}
    />
  );
}
