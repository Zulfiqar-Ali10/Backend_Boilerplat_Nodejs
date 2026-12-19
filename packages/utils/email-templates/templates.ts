import { verifyEmailOtpTemplate } from './verifyEmailOtpTemplate';
import { forgotPasswordOtpTemplate } from './forgotPasswordOtpTemplate';
import { welcomeTemplate } from './welcomeTemplate';

// Template name -> HTML renderer
export const EMAIL_TEMPLATES: Record<
  string,
  (data: Record<string, any>) => string
> = {
  verifyEmailOtpTemplate,
  forgotPasswordOtpTemplate,
  welcomeTemplate,
};

export const renderEmailTemplate = (
  templateName: string,
  data: Record<string, any>
): string => EMAIL_TEMPLATES[templateName]?.(data) ?? '';
