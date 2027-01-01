// Loads the viewers that the app fetches on first use, so a test's wait for a
// viewer never includes the time to load its code. Import it for that effect.
// The PDF viewer is left out: it brings PDF.js, and only tests that replace it need it.
// Not a test file: it registers no `describe` blocks.
import '../../components/artifacts/artifact-frame';
import '../../components/artifacts/artifact-image';
import '../../components/artifacts/artifact-markdown';
import '../../components/artifacts/artifact-table';
import '../../components/artifacts/artifact-text';
