/** The untrusted repository code runs only inside the locked-down container. */
export function buildVerificationWorkflow(baseSha: string, branch: string) {
  if (!/^[a-f0-9]{40}$/.test(baseSha) || !/^patchpilot\/[a-f0-9-]+-\d+$/.test(branch)) throw new Error('Invalid verification reference.');
  return `name: PatchPilot verification
on:
  push:
    branches: ['${branch}']
permissions:
  contents: read
jobs:
  verify:
    runs-on: ubuntu-latest
    timeout-minutes: 8
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
          fetch-depth: 2
      - name: Prepare isolated Python image
        run: |
          mkdir -p /tmp/patchpilot-image
          printf 'FROM python:3.12-slim\\nRUN pip install --no-cache-dir pytest==8.3.5\\nUSER 65534:65534\\n' > /tmp/patchpilot-image/Dockerfile
          docker build -t patchpilot-tests /tmp/patchpilot-image
      - name: Prepare baseline and patched sources
        run: |
          mkdir -p /tmp/patchpilot-before /tmp/patchpilot-after
          git archive ${baseSha} | tar -x -C /tmp/patchpilot-before
          git archive HEAD | tar -x -C /tmp/patchpilot-after
          mkdir -p /tmp/patchpilot-before/tests
          cp /tmp/patchpilot-after/tests/test_patchpilot_regression.py /tmp/patchpilot-before/tests/test_patchpilot_regression.py
          chmod -R a+rX /tmp/patchpilot-before /tmp/patchpilot-after
      - name: Reproduce reported bug
        run: |
          set +e
          timeout 90 docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges --pids-limit 64 --memory 512m --cpus 1 --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m -v /tmp/patchpilot-before:/work:ro -w /work patchpilot-tests python -m pytest -p no:cacheprovider tests/test_patchpilot_regression.py --junitxml=/tmp/result.xml -q > /tmp/baseline.log 2>&1
          result=$?
          cat /tmp/baseline.log
          test "$result" -eq 1 || exit 1
          grep -Eq '[1-9][0-9]* failed' /tmp/baseline.log || exit 1
          ! grep -Eq '[1-9][0-9]* errors?' /tmp/baseline.log || exit 1
      - name: Verify patched suite
        run: |
          timeout 90 docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges --pids-limit 64 --memory 512m --cpus 1 --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m -v /tmp/patchpilot-after:/work:ro -w /work patchpilot-tests python -m pytest -p no:cacheprovider -q
`;
}
