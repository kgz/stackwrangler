import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { TO_IMPLEMENT } from '../components/S3Ui'
import { Notices } from '../components/ServiceUi'
import {
  createTable,
  type AttrType,
  type CapacityMode,
} from '../lib/dynamodb'

const ATTR_TYPES: ReadonlyArray<{ value: AttrType; label: string }> = [
  { value: 'S', label: 'String' },
  { value: 'N', label: 'Number' },
  { value: 'B', label: 'Binary' },
]

export function DynamoDBCreateTablePage() {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [partitionKeyName, setPartitionKeyName] = useState('pk')
  const [partitionKeyType, setPartitionKeyType] = useState<AttrType>('S')
  const [useSortKey, setUseSortKey] = useState(false)
  const [sortKeyName, setSortKeyName] = useState('sk')
  const [sortKeyType, setSortKeyType] = useState<AttrType>('S')
  const [capacityMode, setCapacityMode] =
    useState<CapacityMode>('PAY_PER_REQUEST')
  const [readCapacityUnits, setReadCapacityUnits] = useState('5')
  const [writeCapacityUnits, setWriteCapacityUnits] = useState('5')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onCreate() {
    const tableName = name.trim()
    if (!tableName) {
      setError('Table name is required')
      return
    }
    if (!partitionKeyName.trim()) {
      setError('Partition key name is required')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await createTable({
        name: tableName,
        partitionKeyName,
        partitionKeyType,
        sortKeyName: useSortKey ? sortKeyName : undefined,
        sortKeyType: useSortKey ? sortKeyType : undefined,
        capacityMode,
        readCapacityUnits:
          capacityMode === 'PROVISIONED'
            ? Number(readCapacityUnits)
            : undefined,
        writeCapacityUnits:
          capacityMode === 'PROVISIONED'
            ? Number(writeCapacityUnits)
            : undefined,
      })
      navigate(`/dynamodb/tables/${encodeURIComponent(tableName)}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h1 className="aws-h1">Create table</h1>
      <p className="aws-desc">
        Create a DynamoDB table with a partition key and optional sort key.
        LocalEmu maps this form to <code>CreateTable</code> with on-demand or
        provisioned capacity.
      </p>
      <Notices error={error} />

      <section className="aws-card">
        <div className="aws-card-body aws-form-stack">
          <div className="aws-form-section">
            <h2 className="aws-section-title">Table details</h2>
            <div className="aws-field">
              <label className="aws-label" htmlFor="table-name">
                Table name <span className="req">*</span>
              </label>
              <input
                className="aws-input"
                id="table-name"
                name="name"
                type="text"
                autoComplete="off"
                placeholder="my-table"
                value={name}
                onChange={(e) => setName(e.target.value)}
                data-testid="dynamodb-create-name"
              />
              <p className="aws-hint">
                3–255 characters. Letters, numbers, underscores, hyphens, and
                periods.
              </p>
            </div>
          </div>

          <div className="aws-form-section">
            <h2 className="aws-section-title">Partition key</h2>
            <div className="aws-field">
              <label className="aws-label" htmlFor="pk-name">
                Partition key name <span className="req">*</span>
              </label>
              <input
                className="aws-input"
                id="pk-name"
                name="partitionKeyName"
                type="text"
                autoComplete="off"
                value={partitionKeyName}
                onChange={(e) => setPartitionKeyName(e.target.value)}
                data-testid="dynamodb-create-pk-name"
              />
            </div>
            <div className="aws-field">
              <label className="aws-label" htmlFor="pk-type">
                Type
              </label>
              <select
                className="aws-input"
                id="pk-type"
                value={partitionKeyType}
                onChange={(e) => {
                  const next = ATTR_TYPES.find(
                    (t) => t.value === e.target.value,
                  )?.value
                  if (next) setPartitionKeyType(next)
                }}
                data-testid="dynamodb-create-pk-type"
              >
                {ATTR_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="aws-field">
              <label>
                <input
                  type="checkbox"
                  checked={useSortKey}
                  onChange={(e) => setUseSortKey(e.target.checked)}
                  data-testid="dynamodb-create-use-sk"
                />{' '}
                Add sort key
              </label>
            </div>
            {useSortKey ? (
              <>
                <div className="aws-field">
                  <label className="aws-label" htmlFor="sk-name">
                    Sort key name <span className="req">*</span>
                  </label>
                  <input
                    className="aws-input"
                    id="sk-name"
                    name="sortKeyName"
                    type="text"
                    autoComplete="off"
                    value={sortKeyName}
                    onChange={(e) => setSortKeyName(e.target.value)}
                    data-testid="dynamodb-create-sk-name"
                  />
                </div>
                <div className="aws-field">
                  <label className="aws-label" htmlFor="sk-type">
                    Type
                  </label>
                  <select
                    className="aws-input"
                    id="sk-type"
                    value={sortKeyType}
                    onChange={(e) => {
                      const next = ATTR_TYPES.find(
                        (t) => t.value === e.target.value,
                      )?.value
                      if (next) setSortKeyType(next)
                    }}
                    data-testid="dynamodb-create-sk-type"
                  >
                    {ATTR_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            ) : null}
          </div>

          <div className="aws-form-section">
            <h2 className="aws-section-title">Capacity settings</h2>
            <ul className="aws-radio-list">
              <li>
                <label>
                  <input
                    type="radio"
                    name="capacityMode"
                    value="PAY_PER_REQUEST"
                    checked={capacityMode === 'PAY_PER_REQUEST'}
                    onChange={() => setCapacityMode('PAY_PER_REQUEST')}
                    data-testid="dynamodb-mode-on-demand"
                  />
                  <span>
                    <strong>On-demand</strong>
                    <span className="sub">
                      Pay per request. No capacity planning. Recommended for
                      LocalEmu.
                    </span>
                  </span>
                </label>
              </li>
              <li>
                <label>
                  <input
                    type="radio"
                    name="capacityMode"
                    value="PROVISIONED"
                    checked={capacityMode === 'PROVISIONED'}
                    onChange={() => setCapacityMode('PROVISIONED')}
                    data-testid="dynamodb-mode-provisioned"
                  />
                  <span>
                    <strong>Provisioned</strong>
                    <span className="sub">
                      Specify read and write capacity units.
                    </span>
                  </span>
                </label>
              </li>
            </ul>
            {capacityMode === 'PROVISIONED' ? (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: 12,
                  marginTop: 12,
                }}
              >
                <div className="aws-field">
                  <label className="aws-label" htmlFor="rcu">
                    Read capacity units
                  </label>
                  <input
                    className="aws-input"
                    id="rcu"
                    type="number"
                    min={1}
                    value={readCapacityUnits}
                    onChange={(e) => setReadCapacityUnits(e.target.value)}
                    data-testid="dynamodb-create-rcu"
                  />
                </div>
                <div className="aws-field">
                  <label className="aws-label" htmlFor="wcu">
                    Write capacity units
                  </label>
                  <input
                    className="aws-input"
                    id="wcu"
                    type="number"
                    min={1}
                    value={writeCapacityUnits}
                    onChange={(e) => setWriteCapacityUnits(e.target.value)}
                    data-testid="dynamodb-create-wcu"
                  />
                </div>
              </div>
            ) : null}
          </div>

          <div className="aws-form-section">
            <h2 className="aws-section-title">Additional settings</h2>
            <div className="aws-field">
              <label className="aws-label">Secondary indexes</label>
              <button
                type="button"
                className="btn btn-normal"
                disabled
                aria-disabled="true"
                title={TO_IMPLEMENT}
              >
                Create secondary index…
              </button>
            </div>
            <div className="aws-field">
              <label className="aws-label">Encryption</label>
              <button
                type="button"
                className="btn btn-normal"
                disabled
                aria-disabled="true"
                title={TO_IMPLEMENT}
              >
                Customize encryption settings…
              </button>
            </div>
            <div className="aws-field">
              <label className="aws-label">Tags</label>
              <button
                type="button"
                className="btn btn-normal"
                disabled
                aria-disabled="true"
                title={TO_IMPLEMENT}
              >
                Add tags…
              </button>
            </div>
          </div>
        </div>
      </section>

      <div className="aws-toolbar" style={{ marginTop: 16 }}>
        <Link className="btn btn-normal" to="/dynamodb">
          Cancel
        </Link>
        <div className="spacer" />
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => void onCreate()}
          data-testid="dynamodb-create-submit"
        >
          {busy ? 'Creating…' : 'Create table'}
        </button>
      </div>
    </>
  )
}
