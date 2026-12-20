// Ocena preferencji bez zapisanych preferencji (status 'not-applicable') nie ma tablic checks/reviews.
export function preferenceAssessmentItems(assessment) {
  return [...(Array.isArray(assessment?.checks) ? assessment.checks : []), ...(Array.isArray(assessment?.reviews) ? assessment.reviews : [])];
}
