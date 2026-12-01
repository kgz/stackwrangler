import Editor, { type OnMount } from '@monaco-editor/react'
import type { editor as MonacoEditorNs } from 'monaco-editor'
import {
  forwardRef,
  useImperativeHandle,
  useRef,
  type MutableRefObject,
} from 'react'

type Props = {
  value: string
  language: string
  onChange: (value: string) => void
  path?: string
}

export type MonacoEditorHandle = {
  /** Runs language format; returns model text after format (or throws). */
  formatDocument: () => Promise<string>
}

type MonacoApi = Parameters<OnMount>[1]

let pythonFormatterRegistered = false

function formatPythonLight(source: string): string {
  const lines = source.split('\n').map((line) => {
    const expanded = line.replace(/\t/g, '    ')
    return expanded.replace(/[ \t]+$/u, '')
  })
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  return `${lines.join('\n')}\n`
}

function ensurePythonFormatter(monaco: MonacoApi): void {
  if (pythonFormatterRegistered) return
  pythonFormatterRegistered = true
  monaco.languages.registerDocumentFormattingEditProvider('python', {
    provideDocumentFormattingEdits(model) {
      const text = model.getValue()
      const formatted = formatPythonLight(text)
      if (formatted === text) return []
      return [
        {
          range: model.getFullModelRange(),
          text: formatted,
        },
      ]
    },
  })
}

export const MonacoEditor = forwardRef<MonacoEditorHandle, Props>(
  function MonacoEditor({ value, language, onChange, path }, ref) {
    const editorRef: MutableRefObject<MonacoEditorNs.IStandaloneCodeEditor | null> =
      useRef(null)

    useImperativeHandle(ref, () => ({
      async formatDocument() {
        const ed = editorRef.current
        if (!ed) {
          throw new Error('Editor is not ready')
        }
        const action = ed.getAction('editor.action.formatDocument')
        if (!action || !action.isSupported()) {
          throw new Error('Format is not available for this language')
        }
        await action.run()
        return ed.getValue()
      },
    }))

    const onMount: OnMount = (ed, monaco) => {
      editorRef.current = ed
      ensurePythonFormatter(monaco)
    }

    return (
      <div className="aws-monaco" data-od-id="code-editor">
        <Editor
          height="420px"
          theme="vs-dark"
          language={language}
          path={path}
          value={value}
          onMount={onMount}
          onChange={(next) => onChange(next ?? '')}
          options={{
            minimap: { enabled: false },
            fontSize: 13,
            fontFamily: '"Source Code Pro", ui-monospace, monospace',
            scrollBeyondLastLine: false,
            automaticLayout: true,
            tabSize: 2,
            padding: { top: 12, bottom: 12 },
          }}
        />
      </div>
    )
  },
)
