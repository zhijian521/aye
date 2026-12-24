import { t, type MessageKey } from '../../localization'

// CodeMirror resolves these exact phrase identifiers. Its $ placeholders are handled by CodeMirror.
const keys = {
    Find: 'notes.editor.find',
    Replace: 'notes.editor.replace',
    next: 'notes.editor.next',
    previous: 'notes.editor.previous',
    all: 'notes.editor.selectAll',
    'match case': 'notes.editor.matchCase',
    regexp: 'notes.editor.regex',
    'by word': 'notes.editor.wholeWord',
    replace: 'notes.editor.replace',
    'replace all': 'notes.editor.replaceAll',
    close: 'notes.editor.close',
    'Go to line': 'notes.editor.goToLine',
    go: 'notes.editor.go',
    'replaced match on line $': 'notes.editor.replacedOnLine',
    'replaced $ matches': 'notes.editor.replacedMatches',
    'current match': 'notes.editor.currentMatch',
    'on line': 'notes.editor.onLine',
    'Selection deleted': 'notes.editor.selectionDeleted',
    'Control character': 'notes.editor.controlCharacter',
} as const satisfies Record<string, MessageKey>

export function editorPhrases() {
    return Object.fromEntries(Object.entries(keys).map(([phrase, key]) => [phrase, t(key)]))
}
