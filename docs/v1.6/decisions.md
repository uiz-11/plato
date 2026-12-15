# Decisions: Plato v1.6

Decisions made while doing the tasks, one line each. Spec changes go to the maintainer first; plan and task edits only fix mistakes.

- **D65** (T009) A failed step is a request Key questions declined when it failed before its last try, as `startOverOpen` tells it; such a request keeps the model's own reason in every place. Why: one rule for the build page, Today, the request tile and the toast, and the one the actions already use.
- **D66** (T009) The second part is added from what each place knows. A course build: an app outline build that is not declined and that no later build replaced. A lesson or checkpoint build: its target's latest build while ChatGPT can build. The build page uses its own `canRebuild` and `canTryAgain`. Why: the places that show a reason have no Edit or Try again of their own, and each must agree with the build page.
- **D67** (T009) "10 px above the next row" is measured from the sentence's text to the next step's top edge, since Plato's steps have no divider; the sentence sits between the failed row and its activity. Why: the wireframe's line is the next row's divider.
- **D75** (T010) The icon is a hand-drawn lower-case p, white with a black outline on white, the maintainer's pick. Its sources stay in `scripts/mac/`: `plato-icon.svg` for pictures above 64 px, and `plato-icon-48.svg`, `-32.svg` and `-16.svg` with a heavier outline for the small pictures in `favicon.ico` and `Plato.icns`. Why: a shrunk copy of the large drawing goes thin and grey in a browser tab.
