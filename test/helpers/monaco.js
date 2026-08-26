// A lightweight, dependency-free Monaco Editor mock.
//
// It intentionally models only the surface the UI layer touches, but it keeps
// real decoration state so that breakpoint/highlight logic can be exercised
// for real (add/remove/query) instead of being stubbed away.

let decorationSeq = 0;

export function createMockModel() {
    // Internal store of decorations: { id, range, options }
    const decorations = [];

    return {
        _decorations: decorations,
        getAllDecorations() {
            return decorations.slice();
        },
        getLineDecorations(lineNumber) {
            return decorations.filter(
                (d) =>
                    d.range.startLineNumber <= lineNumber &&
                    d.range.endLineNumber >= lineNumber
            );
        },
    };
}

export function createMockEditor({ value = '' } = {}) {
    const model = createMockModel();
    let currentValue = value;
    const mouseDownHandlers = [];

    const editor = {
        _model: model,
        _mouseDownHandlers: mouseDownHandlers,
        _revealedLines: [],
        getValue() {
            return currentValue;
        },
        setValue(v) {
            currentValue = v;
        },
        getModel() {
            return model;
        },
        onMouseDown(handler) {
            mouseDownHandlers.push(handler);
            return { dispose() {} };
        },
        // Emulate Monaco's deltaDecorations: remove old ids, add new decos.
        deltaDecorations(oldIds, newDecos) {
            for (const id of oldIds) {
                const idx = model._decorations.findIndex((d) => d.id === id);
                if (idx !== -1) model._decorations.splice(idx, 1);
            }
            const newIds = [];
            for (const deco of newDecos) {
                const id = `dec-${++decorationSeq}`;
                model._decorations.push({
                    id,
                    range: {
                        startLineNumber: deco.range.startLineNumber,
                        endLineNumber: deco.range.endLineNumber,
                    },
                    options: deco.options,
                });
                newIds.push(id);
            }
            return newIds;
        },
        revealLineInCenterIfOutsideViewport(line) {
            editor._revealedLines.push(line);
        },
        // Test helper: fire a mouse-down event through registered handlers.
        _fireMouseDown(event) {
            mouseDownHandlers.forEach((h) => h(event));
        },
    };

    return editor;
}

// The global `monaco` namespace the UI code relies on.
export function createMonacoGlobal() {
    let editorToCreate = null;

    const monaco = {
        editor: {
            MouseTargetType: {
                GUTTER_GLYPH_MARGIN: 2,
            },
            // Returns the editor queued via _setNextEditor, or a fresh one.
            create() {
                const ed = editorToCreate || createMockEditor();
                editorToCreate = null;
                return ed;
            },
        },
        Range: class Range {
            constructor(startLineNumber, startColumn, endLineNumber, endColumn) {
                this.startLineNumber = startLineNumber;
                this.startColumn = startColumn;
                this.endLineNumber = endLineNumber;
                this.endColumn = endColumn;
            }
        },
        // Test helper so a test can control which editor create() returns.
        _setNextEditor(ed) {
            editorToCreate = ed;
        },
    };

    return monaco;
}
