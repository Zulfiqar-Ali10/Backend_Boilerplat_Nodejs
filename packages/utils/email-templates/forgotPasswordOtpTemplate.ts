import {
  renderEmailLayout,
  heading,
  paragraph,
  otpBoxes,
  notice,
  BRAND,
} from './layout';

/**
 * Password reset code (Forgot Password → Set New Password)
 * data: { otp, email }
 */
export const forgotPasswordOtpTemplate = (data: Record<string, any>) =>
  renderEmailLayout({
    preheader: `Your ${BRAND.name} password reset code is ${data?.otp}`,
    content: `
      ${heading('Reset your', 'password')}
      ${paragraph(
        'We received a request to reset your password. Enter the code below in the app to choose a new, secure password.'
      )}
      ${otpBoxes(String(data?.otp ?? ''))}
      ${notice('This code expires in <b>5 minutes</b>. Please do not share it with anyone.')}
    `,
    footerNote:
      "If you didn't request a password reset, you can safely ignore this email. Your password won't change.",
  });
