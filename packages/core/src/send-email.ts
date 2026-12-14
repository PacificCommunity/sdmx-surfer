// Outgoing email over the deployment's transport (the stack's `email`,
// deployment-stack.ts), from EMAIL_FROM. Sent once: core does not retry a
// message the transport refuses (EmailTransport.send, define-stack.ts).

import { processEnvironment } from "./env";
import { deploymentEmail } from "./deployment-stack";
import { emailFrom } from "./email-transport";

/** Send one email, or throw saying why the transport did not accept it. */
export async function sendEmail(email: { to: string; subject: string; html: string; text: string }): Promise<void> {
  await deploymentEmail().send({ from: emailFrom(processEnvironment()), ...email });
}

/** Whether the deployment's transport delivers what it accepts (EmailTransport.delivers). */
export function emailDelivers(): boolean {
  return deploymentEmail().delivers !== false;
}
