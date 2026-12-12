'use strict';

function createPromptManager(window, ThemeIcon) {
  let active;
  const dispose = record => {
    if (!record || record.done) return;
    record.done = true;
    if (active === record) active = undefined;
    record.subscriptions.forEach(item => item?.dispose?.());
    try { record.input.dispose(); } catch { /* already disposed */ }
  };
  const dismiss = (reason = 'dismissed') => {
    if (!active) return;
    const record = active;
    dispose(record);
    record.resolve(undefined);
    record.onDismiss?.(reason);
  };
  const own = input => {
    dismiss('replaced');
    const record = { input, subscriptions: [], done: false, resolve: undefined };
    input.ignoreFocusOut = false;
    const close = { iconPath: ThemeIcon ? new ThemeIcon('close') : '$(close)', tooltip: 'Close' };
    input.buttons = [...(input.buttons || []), close];
    record.subscriptions.push(input.onDidTriggerButton(button => {
      if (button === close) dismiss('closed');
    }));
    record.subscriptions.push(input.onDidHide(() => dismiss('hidden')));
    active = record;
    return {
      input, closeButton: close,
      settle(result) {
        if (record.done) return;
        dispose(record);
        record.resolve?.(result);
      },
      promise(onDismiss) {
        record.onDismiss = onDismiss;
        return new Promise(resolve => { record.resolve = resolve; });
      },
      dismiss
    };
  };
  const input = async options => {
    if (!window.createInputBox) return window.showInputBox(options);
    const box = window.createInputBox();
    const owner = own(box);
    Object.assign(box, options || {});
    box.ignoreFocusOut = false;
    box.onDidAccept(() => owner.settle(box.value));
    const result = owner.promise();
    box.show();
    return result;
  };
  const pick = async (items, options = {}) => {
    if (!window.createQuickPick) return window.showQuickPick(items, options);
    const picker = window.createQuickPick();
    const owner = own(picker);
    Object.assign(picker, options, { items });
    picker.ignoreFocusOut = false;
    picker.onDidAccept(() => owner.settle(picker.selectedItems[0]));
    const result = owner.promise();
    picker.show();
    return result;
  };
  return { own, input, pick, createQuickPick: () => window.createQuickPick(), dismiss, active: () => active?.input };
}

module.exports = { createPromptManager };
