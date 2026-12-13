import shell from './window-shell.json' with { type: 'json' };

// Relationship names keep component defaults from adding a second gap.
export const spacing = {
  headerBody: shell.content.headerBodyGap,
  panel: shell.content.panelPadding,
  card: shell.content.cardGap,
  section: shell.content.sectionGap,
  actions: shell.controls.actionGroupGap,
  buttonIcon: shell.controls.buttonIconTextGap,
  buttonInline: shell.controls.buttonHorizontalPadding,
  textPair: shell.content.primarySecondaryTextGap,
  inputAction: shell.controls.inputActionGap,
  fieldFeedback: shell.controls.fieldFeedbackGap,
  thumbnailText: shell.content.thumbnailTextGap,
  caption: shell.content.imageCaptionGap,
  listBlock: shell.content.listRowVerticalPadding,
  fields: shell.content.formFieldGroupGap,
  paragraph: shell.content.paragraphGap,
  fieldInline: shell.controls.fieldHorizontalPadding,
  choiceLabel: shell.controls.choiceControlLabelGap,
  footer: shell.content.dialogContentActionsGap,
  dropdown: shell.controls.dropdownTriggerGap,
  cellInline: shell.content.tableCellHorizontalPadding,
} as const;

export const spacingVariables = Object.fromEntries(
  Object.entries(spacing).map(([name, value]) => [
    `--space-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
    `${value}px`,
  ]),
);
