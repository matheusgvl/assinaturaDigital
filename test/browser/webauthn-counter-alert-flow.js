async (page) => {
  const base = new URL(page.url()).origin;
  const api = `${base}/api/v1`;
  const email = `counter-${crypto.randomUUID()}@example.test`;
  const password = `${crypto.randomUUID()}-Aa9!`;
  const steps = [];
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal',
      hasResidentKey: true, hasUserVerification: true, isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const waitApi = (path) => page.waitForResponse((response) =>
    response.url().endsWith(path) && response.request().method() === 'POST');
  const verify = (condition, message) => { if (!condition) throw new Error(message); };
  const post = async (path, body, token) => {
    const response = await fetch(`${api}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    return { response, body: await response.json().catch(() => undefined) };
  };

  try {
    await page.context().clearCookies();
    await page.goto(`${base}/register`);
    await page.getByLabel('Nome completo').fill('Conta Counter Test');
    await page.getByLabel('E-mail').fill(email);
    await page.getByLabel('Senha', { exact: true }).fill(password);
    await page.getByLabel('Confirmar senha', { exact: true }).fill(password);
    await button('Criar conta').click();
    await page.getByText('Cadastro concluído.', { exact: false }).waitFor();
    await page.goto(`${base}/login`);
    await page.getByLabel('E-mail').fill(email);
    await page.getByLabel('Senha', { exact: true }).fill(password);
    await button('Entrar').click();
    await button('Sair').waitFor();

    await page.getByRole('link', { name: 'Dispositivos', exact: true }).click();
    await page.getByLabel('Senha atual', { exact: true }).fill(password);
    const registered = waitApi('/auth/passkeys/registration/verify');
    await button('Registrar passkey').click();
    verify((await registered).status() === 200, 'Cadastro da passkey falhou');
    await page.getByText('Passkey registrada.', { exact: true }).waitFor();
    await button('Sair').click();
    await page.waitForURL('**/login');

    // O autenticador virtual permite reproduzir uma credencial copiada sem mocks.
    const first = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
    const increased = { ...first.credentials[0], signCount: 50 };
    await cdp.send('WebAuthn.removeCredential', { authenticatorId, credentialId: increased.credentialId });
    await cdp.send('WebAuthn.addCredential', { authenticatorId, credential: increased });
    const accepted = waitApi('/auth/passkeys/authentication/verify');
    await button('Entrar com passkey').click();
    verify((await accepted).status() === 200, 'Contador crescente foi recusado');
    await button('Sair').click();
    await page.waitForURL('**/login');

    const current = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
    const regressed = { ...current.credentials[0], signCount: 0 };
    await cdp.send('WebAuthn.removeCredential', { authenticatorId, credentialId: regressed.credentialId });
    await cdp.send('WebAuthn.addCredential', { authenticatorId, credential: regressed });
    const rejected = waitApi('/auth/passkeys/authentication/verify');
    await button('Entrar com passkey').click();
    const refused = await rejected;
    const refusedBody = await refused.json();
    verify(refused.status() === 401 && !(await refused.headerValue('set-cookie')), 'Contador regressivo emitiu sessão');
    verify(refusedBody.code === 'AUTH_001' && refusedBody.message === 'Passkey verification failed', 'Erro de contador não é genérico');
    verify(!JSON.stringify(refusedBody).includes('counter'), 'Erro expôs contador ao cliente');
    await page.getByText('Não foi possível autenticar com a passkey.', { exact: true }).waitFor();
    steps.push('contador regressivo recusado sem JWT ou cookie');

    await page.goto(`${base}/login`);
    await page.getByLabel('E-mail').fill(email);
    await page.getByLabel('Senha', { exact: true }).fill(password);
    await button('Entrar').click();
    await button('Sair').waitFor();
    await page.goto(`${base}/security`);
    await page.getByText('Contador de segurança da passkey recusado', { exact: true }).waitFor();
    steps.push('alerta visível somente ao titular');

    const ownerLogin = await post('/auth/login', { email, password });
    verify(ownerLogin.response.status === 200, 'Login do titular para consultar alertas falhou');
    const ownerToken = ownerLogin.body.accessToken;
    const alertResponse = await fetch(`${api}/auth/alerts`, { headers: { Authorization: `Bearer ${ownerToken}` } });
    const alerts = await alertResponse.json();
    const suspicious = alerts.find((alert) => alert.type === 'webauthn_counter_suspicious');
    verify(suspicious && suspicious.read === false, 'Alerta de contador não foi persistido');
    verify(!JSON.stringify(suspicious).includes(password), 'Alerta persistido expôs segredo');
    const otherEmail = `other-${crypto.randomUUID()}@example.test`;
    await post('/auth/register', { name: 'Outra Conta', email: otherEmail, password });
    const otherLogin = await post('/auth/login', { email: otherEmail, password });
    const otherResponse = await fetch(`${api}/auth/alerts`, {
      headers: { Authorization: `Bearer ${otherLogin.body.accessToken}` },
    });
    const otherAlerts = await otherResponse.json();
    verify(!otherAlerts.some((alert) => alert.id === suspicious.id), 'Alerta vazou entre contas');
    verify((await post('/auth/alerts/read', { ids: [suspicious.id] }, ownerToken)).response.status === 204, 'Alerta não foi marcado como lido');
    steps.push('persistência, isolamento e leitura atômica do alerta');
    return steps;
  } finally {
    await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
    await cdp.detach();
  }
}
