# Third-party materials

Project-authored code and documentation use the root MIT license. Third-party
code retains its original license; the project license does not replace it.

- `backend/mvnw` and `backend/mvnw.cmd`: Apache Maven Wrapper 3.3.4,
  Apache-2.0. Original headers are preserved. See
  [upstream source](https://github.com/apache/maven-wrapper/tree/maven-wrapper-3.3.4),
  [license](licenses/Apache-2.0.txt), and [notice](licenses/maven-wrapper-NOTICE.txt).
- Maven and npm dependencies are declared in `backend/pom.xml` and
  `frontend/pnpm-lock.yaml`. Their own license files and package metadata apply.
  Dependency binaries, installed packages and built application bundles are not
  included in this source repository.
- Python dependencies, including LangGraph and its transitive dependencies, are
  pinned in `agent/requirements.lock`. Their upstream package licenses apply;
  installing a dependency does not enable its hosted service or cloud tracing.
  The application disables LangSmith tracing for local Agent graph execution.
- The project-authored meal and coupon method packages in `skills/` follow the
  [Agent Skills format](https://agentskills.io/specification); they do not bundle
  third-party skill content.
- k6 is an independently installed Grafana tool. The pinned installer downloads
  the official release and validates its checksum. Its executable and bundled
  dashboard HTML are excluded from this repository.
- Container images retain their upstream licenses. Compose references the images;
  it does not include their files in the source repository.
- `frontend/src/FoodArt.tsx` contains project-authored SVG illustrations; screenshots
  in `docs/evidence` show this application's synthetic demonstration data.
  External design references in documentation are links, not bundled assets.
- The original requirements PDF is local input and excluded from publication;
  this repository does not grant rights to redistribute that attachment.

Recheck dependency licenses when changing dependencies or distributing built
images, binaries or bundles. Source repository preparation is not a full binary
distribution license audit.
