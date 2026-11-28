import { HttpStatus } from '@nestjs/common';
import { ApiException } from '../../common/http/errors/api.exception';
import { API_ERROR_CODES } from '../../common/http/errors/api-error-codes';

/**
 * Mantém a identidade somente no fluxo interno de auditoria.
 * A resposta HTTP herda a mesma mensagem genérica de qualquer falha WebAuthn.
 */
export class SuspiciousPasskeyCounterException extends ApiException {
  constructor(readonly userId: string) {
    super(
      API_ERROR_CODES.AUTHENTICATION,
      HttpStatus.UNAUTHORIZED,
      'Passkey verification failed',
    );
  }
}
