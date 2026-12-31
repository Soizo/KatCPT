/** Preferences → Connect: CLI-first read-only connectors. GitHub runs `gh`,
 * Mail runs `himalaya` and Gmail runs Google's `gwscli`. Mail and Gmail bind
 * multiple accounts per Profile, each with its own secret ref and editor
 * subpage; YAML holds only non-secret settings and `enabled` switches. */

import { GithubConnectFieldset } from "./github-connect-fieldset";
import { MailConnectFieldset } from "./mail-connect-fieldset";
import { GmailConnectFieldset } from "./gmail-connect-fieldset";

export function ConnectSection({
  onEditMail,
  onEditGmail,
}: {
  onEditMail?: (accountId: string) => void;
  onEditGmail?: (accountId: string) => void;
} = {}) {
  return (
    <div className="flex flex-col gap-5" data-slot="aui_connect-section">
      <GithubConnectFieldset />
      <MailConnectFieldset onEdit={onEditMail} />
      <GmailConnectFieldset onEdit={onEditGmail} />
    </div>
  );
}
