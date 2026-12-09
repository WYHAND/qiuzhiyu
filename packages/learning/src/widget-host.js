// Widgets restored by Theia may still belong to a dock/panel. Let their layout
// release them before using Lumino's root-widget attach/detach operations.
// Keep the widget and document alive so switching files preserves dirty edits.
export function releaseWidget(widget, Widget) {
  if (!widget) return;
  if (widget.parent) widget.parent = null;
  if (widget.isAttached) Widget.detach(widget);
}

export function mountWidget(widget, host, Widget) {
  releaseWidget(widget, Widget);
  Widget.attach(widget, host);
  widget.show();
}
