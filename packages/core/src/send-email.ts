// Outgoing email over the deployment's transport (the stack's `email`,
// deployment-stack.ts), from EMAIL_FROM.

import { deploymentStack } from "./deployment-stack";
import { emailFrom, isLogEmail } from "./email-transport";

/** Send one email, or throw saying why it could not go. */
export async function sendEmail(email: { to: string; subject: string; html: string; text: string }): Promise<void> {
  await deploymentStack().email.send({ from: emailFrom(process.env), ...email });
}

/** Whether the deployment delivers email: every transport but the development log. */
export function emailDelivers(): boolean {
  return !isLogEmail(deploymentStack().email);
}
