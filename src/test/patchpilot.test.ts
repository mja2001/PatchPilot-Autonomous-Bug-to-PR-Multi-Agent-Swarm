import { describe, expect, it } from 'vitest';
import { parseIssueUrl, validatePatchFiles, canRetry, verificationStatus } from '@/lib/patchpilot';
import { buildVerificationWorkflow } from '@/lib/verification';
describe('PatchPilot guardrails', () => {
  it('accepts only a GitHub issue URL', () => {
    expect(parseIssueUrl('https://github.com/owner/repo/issues/12')).toEqual({repo:'owner/repo',number:12});
    for(const url of ['https://evil.example/owner/repo/issues/12','https://github.com/owner/repo/pull/12','http://github.com/owner/repo/issues/12','https://github.com/a/b/issues/0']) expect(()=>parseIssueUrl(url)).toThrow();
  });
  it('requires a source fix and dedicated regression test', () => {
    const files=[{path:'app.py',content:'fixed'},{path:'tests/test_patchpilot_regression.py',content:'test'}];
    expect(()=>validatePatchFiles(files,['app.py'])).not.toThrow();
    expect(()=>validatePatchFiles([files[0]!],['app.py'])).toThrow();
    expect(()=>validatePatchFiles([files[1]!],['app.py'])).toThrow();
  });
  it('rejects traversal, hidden paths, duplicate paths, dependencies, and changes to existing tests', () => {
    for(const path of ['../app.py','.github/script.py','app.py/../../evil.py','requirements.txt','tests/test_existing.py']) expect(()=>validatePatchFiles([{path,content:'x'},{path:'tests/test_patchpilot_regression.py',content:'test'}],['app.py','tests/test_existing.py'])).toThrow();
    expect(()=>validatePatchFiles([{path:'app.py',content:'x'},{path:'app.py',content:'x'}],['app.py'])).toThrow();
  });
  it('caps failed verification revisions at three attempts', () => {
    expect(canRetry(1,'failed')).toBe(true); expect(canRetry(2,'failed')).toBe(true); expect(canRetry(3,'failed')).toBe(false);expect(canRetry(1,'verified')).toBe(false);
  });
  it('marks only a completed successful workflow verified', () => {
    expect(verificationStatus('in_progress',null)).toBe('verifying');expect(verificationStatus('completed','success')).toBe('verified');expect(verificationStatus('completed','failure')).toBe('failed');expect(verificationStatus('completed','cancelled')).toBe('failed');
  });
  it('isolates code execution and requires baseline failure then patched success', () => {
    const workflow=buildVerificationWorkflow('a'.repeat(40),'patchpilot/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa-1');
    expect(workflow).toContain('persist-credentials: false');expect(workflow).toContain('--network none');expect(workflow).toContain('--cap-drop ALL');expect(workflow).toContain('USER 65534:65534');expect(workflow).toContain('test "$result" -eq 1 || exit 1');expect(workflow).toContain('python -m pytest -p no:cacheprovider -q');expect(()=>buildVerificationWorkflow('main; rm -rf /','unsafe')).toThrow();
  });
});
