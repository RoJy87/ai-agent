/**
 * Текущий ход агента и его сигнал отмены — общий на процесс, чтобы Ctrl+C
 * останавливал и основной цикл, и субагентов, запущенных из него.
 */

let _controller: AbortController | null = null;

export function beginTurn(): AbortController {
  _controller = new AbortController();
  return _controller;
}

export function endTurn(): void {
  _controller = null;
}

export function interruptTurn(): void {
  _controller?.abort();
}

export function isInterrupted(): boolean {
  return _controller?.signal.aborted === true;
}

export function turnSignal(): AbortSignal | undefined {
  return _controller?.signal;
}
