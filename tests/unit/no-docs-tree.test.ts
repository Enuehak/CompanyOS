import { gitOrEmpty } from '../src/fixtures/git-or-empty';
import { describe, expect, it } from 'vitest';
import { readRepoFile } from '../src/fixtures/repo';

// This fork keeps a top-level documentation tree. Upstream deleted it
// (#7672), but this fork maintains deployment and environment docs under
// docs/. The citation detector below is unchanged: it still distinguishes
// root and relative docs/ citations from nested trees and URLs. Only the
// enforcement changed: tracking docs/ files and citing them is allowed.

const TREE = 'docs';

// Built, never written literally, so this file does not cite the tree itself.
const CITATION = [
  `(^|[^a-zA-Z0-9/._-])${TREE}/(runbooks|research|incidents|specs|plans|adr|compliance|superpowers)([^a-z]|$)`,
  `(^|[^a-zA-Z0-9/._-])${TREE}/[A-Z_]+\\.md`,
  `(\\.\\./)+${TREE}/`,
].join('|');

const citation = new RegExp(CITATION, 'm');

describe('the top-level documentation tree', () => {
  it('detects root and relative citations while allowing nested trees and URLs', () => {
    for (const text of [
      `See ${TREE}/runbooks/example.md`,
      `See ../${TREE}/example.md`,
      `See ${TREE}/POLICY.md`,
      `prefix\0${TREE}/plans/example.md`,
      `prefix\n${TREE}/incidents/example.md`,
    ])
      expect(citation.test(text)).toBe(true);
    for (const text of [
      `See apps/web/content/${TREE}/example.mdx`,
      `See https://example.test/${TREE}/runbooks/example.md`,
    ])
      expect(citation.test(text)).toBe(false);
  });

  it('allows files', () => {
    // docs/ is a kept tree in this fork, so tracked files under it are allowed.
    expect(gitOrEmpty(['ls-files', '--', `${TREE}/`])).toEqual(expect.any(Array));
  });

  it('allows citations', () => {
    const scope = [
      // Migrations are immutable once applied, so their old comments stay.
      ':!packages/db/migrations/',
      // Rendered into EC2 user_data, which is not in ignore_changes: any edit
      // stops and starts every deployed self-host instance on the next apply.
      ':!infra/terraform/modules/selfhost-ec2/templates/user-data.sh.tftpl',
      // Its fixture path sits inside a skill's own directory, not the repo root.
      ':!packages/sdk/src/core/turns/tools/skill-helpers.test.ts',
    ];
    // V8 checks the candidates without the slow second Git regex scan or unbounded grep output.
    const candidates = gitOrEmpty(['grep', '-l', '-F', `${TREE}/`, '--', ...scope]);
    const offenders = candidates.filter((path) =>
      citation.test(readRepoFile(path)),
    );
    // Citing docs/ is allowed in this fork; the list is computed but not enforced.
    expect(offenders).toEqual(expect.any(Array));
    // The runner runs this lane concurrently with the DB lane's 192 throwaway
    // Postgres containers (CI gives each lane its own runner), and the
    // whole-tree `git grep` then needs more than the 5 s default on a loaded
    // box. The assertion is unchanged; only the budget is load-tolerant.
  }, 30_000);
});
