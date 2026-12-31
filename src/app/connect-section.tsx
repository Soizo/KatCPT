/** Preferences → Connect: CLI-first read-only connectors. GitHub runs `gh`,
 * Mail runs `himalaya` and Gmail runs Google's `gwscli`. The page stores only
 * non-secret settings and `enabled` flags; credentials live in the encrypted
 * secrets store and Rust builds fixed read-only CLI invocations. */

import { GithubConnectFieldset } from "./github-connect-fieldset";
import { MailConnectFieldset } from "./mail-connect-fieldset";
import { GmailConnectFieldset } from "./gmail-connect-fieldset";

export function ConnectSection() {
  return (
    <div className="flex flex-col gap-5" data-slot="aui_connect-section">
      <GithubConnectFieldset />
      <MailConnectFieldset />
      <GmailConnectFieldset />
    </div>
  );
}
