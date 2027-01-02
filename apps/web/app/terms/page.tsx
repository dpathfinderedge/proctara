import { Information } from "@/components/marketing/policies";
export const metadata = {
  title: "Terms overview | Proctara",
  robots: { index: false },
};
export default function Terms() {
  return (
    <Information
      title="Terms overview"
      sections={[
        [
          "Joining Proctara",
          "An organization administrator registers the workspace. Instructors and learners use an invitation from their organization. Each person signs in with their own account.",
        ],
        [
          "Assessments",
          "Your organization sets the assessment instructions, permitted attempts, deadlines and release policy. Review these details before starting. Ask your instructor about accommodations, technical interruptions or grading questions.",
        ],
        [
          "Plans and trials",
          "Free has no expiry date and requires no card. An eligible workspace can choose a Professional trial. Trial expiry does not trigger a charge. Preview plans are unavailable for purchase.",
        ],
        [
          "Commercial arrangements",
          "A demo request starts a conversation. It does not create a subscription, confirm an Enterprise agreement or authorize a payment.",
        ],
      ]}
    />
  );
}
