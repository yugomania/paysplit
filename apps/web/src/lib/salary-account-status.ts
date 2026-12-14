export type SalaryAccountUiState = 'NOT_CREATED' | 'LOADING' | 'PENDING' | 'ACTIVE' | 'FAILED';

export const SALARY_ACCOUNT_COPY = {
  heading: 'Create Your Salary Account',
  description:
    'Get a dedicated virtual account to receive your salary and automatically distribute it according to your split rules.',
  createButton: 'Create Salary Account',
  creatingLabel: 'Creating your account...',
  statusMessages: {
    NOT_CREATED: 'Create your salary account.',
    LOADING: 'Creating your salary account...',
    PENDING: "Your salary account is being created. We'll update you once it's ready.",
    ACTIVE: 'Your salary account is ready!',
    FAILED: "We couldn't create your salary account. Please try again.",
  },
} as const;

export function getSalaryAccountStatusMessage(state: SalaryAccountUiState): string {
  return SALARY_ACCOUNT_COPY.statusMessages[state];
}
