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

## 美食摄影

本地图库采用 [Pexels License](https://www.pexels.com/license/) 授权的摄影作品，已裁剪并转换为 WebP。

| 图片 | 摄影师 | 原作 |
| --- | --- | --- |
| store-rice.webp | Alesia Kozik | [Pexels](https://www.pexels.com/photo/dinner-dish-with-rice-chicken-and-vegetables-6066052/) |
| store-salad.webp | Ella Olsson | [Pexels](https://www.pexels.com/photo/flat-lay-photography-of-vegetable-salad-on-plate-1640777/) |
| store-noodle.webp | UNDO KIM | [Pexels](https://www.pexels.com/photo/delicious-asian-noodle-soup-with-beef-and-vegetables-34834548/) |
| store-tea.webp | 🇻🇳🇻🇳Nguyễn Tiến Thịnh 🇻🇳🇻🇳 | [Pexels](https://www.pexels.com/photo/refreshing-iced-thai-milk-tea-on-wooden-table-33241812/) |
| dish-teriyaki-chicken.webp | Nadin Sh | [Pexels](https://www.pexels.com/photo/delicious-teriyaki-chicken-rice-bowl-close-up-28442544/) |
| dish-tomato-egg.webp | 木 灬 | [Pexels](https://www.pexels.com/photo/delicious-chinese-tomato-and-egg-stir-fry-29529570/) |
| dish-spicy-beef.webp | Ali Dashti | [Pexels](https://www.pexels.com/photo/bowl-of-rice-with-meat-and-chili-peppers-26341190/) |
| dish-mushroom-soup.webp | ahmed kh. jami | [Pexels](https://www.pexels.com/photo/delicious-creamy-chicken-and-mushroom-soup-28896610/) |
| dish-chicken-bowl.webp | Valeria Boltneva | [Pexels](https://www.pexels.com/photo/a-bowl-of-salad-with-chicken-vegetables-and-dressing-27969809/) |
| dish-rainbow-salad.webp | Karen Laårk Boshoff | [Pexels](https://www.pexels.com/photo/quinoa-salad-on-ceramic-bowl-9893176/) |
| dish-avocado-sandwich.webp | Nicola Barts | [Pexels](https://www.pexels.com/photo/avocado-with-poached-egg-sandwich-7936743/) |
| dish-tomato-noodle.webp | Riandy Saputra | [Pexels](https://www.pexels.com/photo/delicious-bowl-of-asian-noodle-soup-with-egg-35936298/) |
| dish-beef-noodle.webp | Change C.C | [Pexels](https://www.pexels.com/photo/close-up-of-a-bowl-of-a-beef-noodle-soup-20824932/) |
| dish-scallion-noodle.webp | Change C.C | [Pexels](https://www.pexels.com/photo/delicious-asian-noodles-with-chopsticks-34618114/) |
| dish-jasmine-milk-tea.webp | Amir Shrestha | [Pexels](https://www.pexels.com/photo/milk-tea-on-a-glass-cup-13377433/) |
| dish-lime-tea.webp | Donald Martinez | [Pexels](https://www.pexels.com/photo/a-glass-of-iced-tea-with-sliced-lime-5455637/) |
| dish-scone.webp | Kübra Ünal | [Pexels](https://www.pexels.com/photo/delicious-scones-with-homemade-berry-jam-29156661/) |
| preset-braised-pork.webp | hung chou | [Pexels](https://www.pexels.com/photo/taiwanese-braised-pork-rice-with-soft-boiled-egg-36738568/) |
| preset-curry-rice.webp | Gu Ko | [Pexels](https://www.pexels.com/photo/japanese-curry-rice-on-blue-ceramic-plate-31872335/) |
| preset-dumpling.webp | Anna Tarazevich | [Pexels](https://www.pexels.com/photo/steamed-dumplings-on-a-ceramic-plate-7287689/) |
| preset-wonton.webp | J.D. Books | [Pexels](https://www.pexels.com/photo/delicious-wonton-soup-in-ceramic-bowl-37113522/) |
| preset-coffee.webp | azra melek | [Pexels](https://www.pexels.com/photo/close-up-of-creamy-cappuccino-in-ceramic-cup-36010234/) |
| preset-dessert.webp | Sarah AlAmeri | [Pexels](https://www.pexels.com/photo/close-up-of-pastry-with-cream-and-strawberries-26238520/) |
| banner-lunch-feast.webp | Frank Ouyang | [Pexels](https://www.pexels.com/photo/traditional-chinese-banquet-arrangement-37832860/) |
| banner-ai-assistant.webp | Marina Leonova | [Pexels](https://www.pexels.com/photo/cooked-food-on-the-table-9433004/) |
