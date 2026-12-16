# Security

**In five lines**
- **Report a problem** with GitHub Security Advisories of this repository ("Security" tab, "Report a vulnerability"): not a
  public issue, not e-mail. Do not include real data from your terminals.
- **We answer in the advisory within 7 days** (usually sooner), and say what we will do and roughly when.
- **Only the latest release is supported.** A fix is a new release; the CHANGELOG says what it fixed.
- **Atalaya listens on `127.0.0.1` only** and everything it sees stays in memory. Answering a terminal and opening one are
  the only things it writes, and the only thing that spends money is the confirmation of Compare.
- **The full threat model** (what it resists, what it does not, what it depends on) is in
  [docs/threat-model.md](https://github.com/UwU8858/atalaya/blob/main/docs/threat-model.md).

Atalaya is a local dashboard that can **answer** the permission prompts of your Claude Code terminals and **open** new
ones. That makes it a sensitive tool: a mistake in it is a mistake in what your terminals are allowed to run.

## Reporting a problem

Please use **GitHub Security Advisories** of the project's repository ("Security" tab, "Report a vulnerability"), not a
public issue and not e-mail. Say what you did, what you expected and what happened; a small script is the best proof.
Please do not include real data from your terminals. We answer in the advisory within 7 days.

Only the latest release is supported.
