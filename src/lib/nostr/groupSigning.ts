import { t } from '../../i18n'

/** A changed timestamp invalidates the ordering of group control events. */
export class GroupSignerTimestampError extends Error {
  readonly code = 'GROUP_SIGNER_TIMESTAMP_MISMATCH'

  constructor() {
    super(t('chat.group.error.signerTimestamp'))
    this.name = 'GroupSignerTimestampError'
  }
}

export function isGroupSignerTimestampError(error: unknown): error is GroupSignerTimestampError {
  return error instanceof GroupSignerTimestampError
}

export function requireGroupSignerTimestamp(kind: number, requested: number, signed: number): void {
  if ((kind === 39100 || kind === 39101) && signed !== requested) {
    throw new GroupSignerTimestampError()
  }
}
