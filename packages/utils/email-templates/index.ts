import { ExternalServiceError } from '../../../packages/error-handaler';
import sgMail from '@sendgrid/mail';
import { renderEmailTemplate } from './templates';
import logger from '../../../src/utils/logger';

// Set EMAIL_ENABLED=false to skip sending in local development (the email is logged instead)
const enabled = process.env.EMAIL_ENABLED !== 'false';
const emailSender = process.env.SENDGRID_FROM_EMAIL;
const senderName =
  process.env.SENDGRID_FROM_NAME || process.env.APP_NAME || 'App';

if (process.env.SENDGRID_API_KEY) {
  sgMail.setApiKey(process.env.SENDGRID_API_KEY);
}

/**
 * Send an email through SendGrid using one of the HTML templates in ./templates.ts
 */
export const sendEmail = async (
  email: string,
  subject: string,
  text: string,
  emailTemplateName: string,
  data: Record<string, string>
) => {
  if (!email || !subject || !text || !emailTemplateName) {
    return 'Email, subject, text, and emailTemplateName are required';
  }

  if (!enabled) {
    logger.info('Email sending disabled (EMAIL_ENABLED=false)', {
      to: email,
      subject,
      template: emailTemplateName,
    });
    return 'Email sending is disabled';
  }

  if (!process.env.SENDGRID_API_KEY || !emailSender) {
    logger.error(
      'SendGrid is not configured (SENDGRID_API_KEY / SENDGRID_FROM_EMAIL)'
    );
    throw new ExternalServiceError('Email', 'Email service is not configured');
  }

  try {
    const template = renderEmailTemplate(emailTemplateName, data);

    await sgMail.send({
      to: email,
      from: { email: emailSender, name: senderName },
      subject,
      text,
      html: template,
    });
  } catch (error) {
    logger.error('Error sending email:', error);

    // Enhanced error logging for SendGrid
    if (error && typeof error === 'object' && 'response' in error) {
      const sgError = error as any;
      logger.error('SendGrid Error Details:', {
        statusCode: sgError.code,
        errors: sgError.response?.body?.errors,
      });
    }

    throw new ExternalServiceError('Email', 'Failed to send email');
  }
};
