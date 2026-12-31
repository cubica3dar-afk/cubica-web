/* Administrative intake of a communication already received by Cúbica. */
(function () {
  function element(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function mount(host, { owner, rpc, current, refresh, open }) {
    const box = element('details');
    box.className = 'wd-intake';
    box.append(element('summary', 'Registrar una comunicación recibida por otro canal'));
    const form = element('form');
    const status = element('p');
    status.setAttribute('role', 'status');
    box.append(form, status);
    host.append(box);
    const fields = {};
    function field(name, title, type, required = true) {
      const label = element('label', title);
      const control = element(type === 'select' ? 'select' : 'input');
      if (type !== 'select') control.type = type;
      control.required = required;
      control.name = name;
      control.maxLength = 2000;
      label.append(control);
      form.append(label);
      fields[name] = control;
      return control;
    }
    const channel = field('channel', 'Canal por el que se recibió', 'select');
    for (const [value, title] of [['email', 'Correo electrónico'], ['other_authorized', 'Otro canal autorizado (identificar en la evidencia)']]) {
      const option = element('option', title);
      option.value = value;
      channel.append(option);
    }
    const description = field('channel_detail', 'Canal y constancia de su autorización', 'text', false);
    channel.onchange = () => { const other = channel.value === 'other_authorized'; description.parentElement.hidden = !other; description.required = other; };
    channel.onchange();
    field('received', 'Fecha y hora de recepción original (' + Intl.DateTimeFormat().resolvedOptions().timeZone + ')', 'datetime-local');
    const reference = field('reference', 'Referencia estable del mensaje original (por ejemplo, Message-ID)', 'text');
    reference.minLength = 3; reference.maxLength = 240;
    field('email', 'Correo de contacto del solicitante', 'email');
    field('order', 'Referencia del pedido, si se conoce', 'text', false).maxLength = 100;
    field('evidence', 'Constancia del canal, mensaje y recepción (mínimo 10 caracteres)', 'text').minLength = 10;
    field('reason', 'Motivo de la incorporación', 'text');
    const code = field('code', 'Código del expediente existente, si corresponde', 'text', false);
    const version = field('version', 'Versión consultada del expediente existente', 'number', false);
    version.min = 1;

    const independent = field('independent', 'Revisé las coincidencias y confirmé que esta solicitud es independiente', 'checkbox', false);
    code.oninput = () => { version.required = Boolean(code.value.trim()); independent.disabled = version.required; if (version.required) independent.checked = false; };
    const submit = element('button', 'Registrar recepción externa');
    const reconcile = element('button', 'Conciliar recepción externa pendiente');
    submit.type = 'submit';
    reconcile.type = 'button';
    form.append(submit, reconcile);
    const key = 'cubica.withdrawal.intake.' + owner;
    const attempts = window.cubicaWithdrawalAttempts;
    let busy = false;
    const reread = element('button', 'Consultar versión vigente');
    reread.type = 'button';
    reread.hidden = true;
    form.append(reread);
    reread.onclick = () => apply(async () => {
      const target = code.value.trim().toUpperCase();
      if (!target) return;
      const page = await rpc('admin_withdrawals', { p_search: target, p_state: '', p_offset: 0 });
      if (!current() || code.value.trim().toUpperCase() !== target) return;
      const match = page.items.find(item => item.code === target);
      status.textContent = match
        ? 'Versión vigente: ' + match.version + '. Revisá el expediente antes de actualizar el campo de versión.'
        : 'No se encontró el expediente. Verificá el código.';
    });

    async function apply(fn) {
      if (busy || !current()) return;
      busy = true;
      submit.disabled = reconcile.disabled = true;
      try {
        await fn();
      } catch (error) {
        if (current()) {
          const hint = String(error?.message || '');
          status.textContent = hint.includes('duplicate_review_required')
            ? 'Se encontraron coincidencias. Consultá el listado y conciliá el intento antes de asociar el mensaje o confirmar que es independiente.'
            : 'Resultado pendiente de comprobación. Conciliá antes de iniciar otra operación.';
        }
      } finally {
        busy = false;
        if (current()) submit.disabled = reconcile.disabled = false;
      }
    }
    form.onsubmit = e => {
      e.preventDefault();
      apply(async () => {
        const args = {
          p_received_at: new Date(fields.received.value).toISOString(), p_channel: channel.value,
          p_channel_detail: channel.value === 'other_authorized' ? description.value.trim() : '', p_source_ref: fields.reference.value.trim(), p_email: fields.email.value.trim(),
          p_order_hint: fields.order.value.trim(), p_evidence: fields.evidence.value.trim(),
          p_reason: fields.reason.value.trim(), p_existing_code: code.value.trim().toUpperCase(),
          p_independent: independent.checked, p_version: code.value.trim() ? Number(version.value) : null
        };
        if (!confirm('¿Registrar la recepción con la fecha original indicada? Verificá si ya existe un expediente.')) return;
        const uuid = crypto.randomUUID();
        const marker = await attempts.update(key, old => current() ? (old || uuid) : old);
        if (!current()) return;
        if (marker !== uuid) {
          status.textContent = 'Ya existe una incorporación pendiente en este perfil. Conciliá antes de continuar.';
          return;
        }
        let result;
        try {
          result = await rpc('admin_withdrawal_intake', { ...args, p_operation: uuid });
        } catch (error) {
          if (!current()) return;
          if (error?.code !== 'PT409' || error.message !== 'version_conflict') throw error;
          await attempts.removeIf(key, uuid);
          if (!current()) return;
          reread.hidden = false;
          status.textContent = 'La versión cambió. No se registró la recepción. Consultá la versión vigente antes de continuar.';
          return;
        }
        if (!current()) return;
        await attempts.removeIf(key, uuid);
        if (!current()) return;
        reread.hidden = true;
        form.reset(); channel.onchange(); code.oninput();
        version.required = false;
        status.textContent = 'Recepción registrada en el expediente ' + result.request.code;
        await refresh();
        if (current()) await open(result.request.id);
      });
    };
    reconcile.onclick = () => apply(async () => {
      const uuid = await attempts.read(key);
      if (!current()) return;
      if (!uuid) { status.textContent = 'Sin incorporación pendiente en este navegador.'; return; }
      const args = { p_operation: uuid, p_void: false };
      let result = await rpc('admin_withdrawal_intake_attempt', args);
      if (!current()) return;
      if (result.status === 'unknown') {
        if (!confirm('Todavía no hay constancia. ¿Esperar una incorporación en curso o bloquear definitivamente su llegada tardía?')) return;
        result = await rpc('admin_withdrawal_intake_attempt', { ...args, p_void: true });
      }
      if (!current() || !['recorded', 'voided'].includes(result.status)) return;
      await attempts.removeIf(key, uuid);
      if (!current()) return;
      status.textContent = result.status === 'recorded' ? 'Recepción confirmada en el historial.' : 'Intento anulado. Revisá los datos antes de volver a registrar.';
      await refresh();
      if (current() && result.request_id) await open(result.request_id);
    });
  }
  window.cubicaWithdrawalIntake = { mount };
})();
