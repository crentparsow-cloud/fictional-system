import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const web = join(__dirname, "..");
const read = (p: string) => readFileSync(join(web, p), "utf8");

/** Second Syracuse review, PR-06: Studio forms redirected with ?notice=invalid and lost what was typed. */
describe("Studio forms keep input (PR-06)", () => {
  const actions = read("app/studio/actions.ts");

  it("the book, profile, bio and submission actions return form state", () => {
    for (const name of ["saveBook", "saveProfile", "submitBio", "createSubmission"]) {
      expect(actions).toMatch(new RegExp(`export async function ${name}\\(prev: FormState, formData: FormData\\): Promise<FormState>`));
    }
  });

  it("a field problem names the field instead of redirecting with invalid", () => {
    expect(actions).toContain('problems.isbns = STUDIO_NOTICES["isbn-invalid"].text');
    expect(actions).toContain("problems.brief =");
    expect(actions).toContain("problems.website =");
    expect(actions).not.toMatch(/if \(isbns === null\) back\(/);
    expect(actions).not.toMatch(/if \(!route \|\| !brief\) back\(/);
  });

  it("the forms use useActionState with the focused summary", () => {
    for (const [file, action] of <[string, string][]>[
      ["components/studio/BookForm.tsx", "saveBook"],
      ["components/studio/SubmissionForm.tsx", "createSubmission"],
      ["components/studio/ProfileForms.tsx", "saveProfile"],
      ["components/studio/ProfileForms.tsx", "submitBio"],
    ]) {
      const s = read(file);
      expect(s, file).toContain(`useActionState(${action}`);
      expect(s, file).toContain("<ErrorSummary");
    }
  });
});
