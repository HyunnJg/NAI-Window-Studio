export const IMAGE_SUBSCRIPTION_URL = 'https://image.novelai.net/user/subscription';

export function imageAnlasBalance(subscription: unknown): number {
  const steps = (subscription as { trainingStepsLeft?: Record<string, unknown> } | null)?.trainingStepsLeft;
  const fixed = steps?.fixedTrainingStepsLeft;
  const purchased = steps?.purchasedTrainingSteps;
  if (
    typeof fixed !== 'number' || !Number.isSafeInteger(fixed) || fixed < 0 ||
    typeof purchased !== 'number' || !Number.isSafeInteger(purchased) || purchased < 0 ||
    !Number.isSafeInteger(fixed + purchased)
  ) throw new Error('Invalid image Anlas balance');
  return fixed + purchased;
}
