const allowedOrigin = 'https://dubai-essences.luismolina01115.workers.dev';
const allowedHostname = 'dubai-essences.luismolina01115.workers.dev';
const maxRequestBytes = 20_000;

const corsHeaders = (origin: string) => ({
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin'
});

const jsonResponse = (status: number, body: Record<string, unknown>, origin: string) =>
    new Response(JSON.stringify(body), {
        status,
        headers: {
            ...corsHeaders(origin),
            'Content-Type': 'application/json'
        }
    });

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

Deno.serve(async (request) => {
    const origin = request.headers.get('origin') || '';
    if (origin !== allowedOrigin) {
        return new Response('Forbidden origin', { status: 403 });
    }
    if (request.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders(origin) });
    }
    if (request.method !== 'POST') {
        return jsonResponse(405, { error: 'Method not allowed' }, origin);
    }
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
        return jsonResponse(415, { error: 'Content type must be application/json' }, origin);
    }
    if (Deno.env.get('STORE_ORDERS_ENABLED') !== 'true') {
        return jsonResponse(503, { error: 'Order submission is not enabled' }, origin);
    }

    const contentLength = Number(request.headers.get('content-length') || 0);
    if (contentLength > maxRequestBytes) {
        return jsonResponse(413, { error: 'Request is too large' }, origin);
    }

    const reader = request.body?.getReader();
    if (!reader) {
        return jsonResponse(400, { error: 'Invalid request' }, origin);
    }

    const chunks: Uint8Array[] = [];
    let requestBytes = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) {
                break;
            }
            requestBytes += value.byteLength;
            if (requestBytes > maxRequestBytes) {
                try {
                    await reader.cancel();
                } catch (error) {
                    console.error('Could not cancel oversized order request:', error);
                }
                return jsonResponse(413, { error: 'Request is too large' }, origin);
            }
            chunks.push(value);
        }
    } catch (error) {
        console.error('Could not read order request body:', error);
        return jsonResponse(400, { error: 'Invalid request' }, origin);
    }

    const requestBody = new Uint8Array(requestBytes);
    let bodyOffset = 0;
    for (const chunk of chunks) {
        requestBody.set(chunk, bodyOffset);
        bodyOffset += chunk.byteLength;
    }
    const rawBody = new TextDecoder().decode(requestBody);

    let body: unknown;
    try {
        body = JSON.parse(rawBody);
    } catch (error) {
        console.error('Invalid order request JSON:', error);
        return jsonResponse(400, { error: 'Invalid request' }, origin);
    }
    if (!isRecord(body)) {
        return jsonResponse(400, { error: 'Invalid request' }, origin);
    }

    const customerName = typeof body.customerName === 'string' ? body.customerName.trim() : '';
    const customerEmail = typeof body.customerEmail === 'string' ? body.customerEmail.trim() : '';
    const customerPhone = typeof body.customerPhone === 'string' ? body.customerPhone.trim() : '';
    const customerAddress = typeof body.customerAddress === 'string' ? body.customerAddress.trim() : '';
    const turnstileToken = typeof body.turnstileToken === 'string' ? body.turnstileToken : '';
    const privacyAccepted = body.privacyAccepted === true;
    const items = body.items;

    if (
        customerName.length < 2 || customerName.length > 120 ||
        customerEmail.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail) ||
        customerPhone.length < 6 || customerPhone.length > 40 ||
        customerAddress.length < 5 || customerAddress.length > 500 ||
        !privacyAccepted ||
        turnstileToken.length === 0 || turnstileToken.length > 2048 ||
        !Array.isArray(items) || items.length === 0 || items.length > 20
    ) {
        return jsonResponse(400, { error: 'Revisa los datos del pedido e inténtalo de nuevo.' }, origin);
    }

    const orderItems: Array<{ product_id: string; quantity: number }> = [];
    for (const item of items) {
        if (
            !isRecord(item) ||
            typeof item.productId !== 'string' ||
            item.productId.trim().length === 0 ||
            item.productId.trim().length > 160 ||
            !Number.isSafeInteger(item.quantity) ||
            Number(item.quantity) < 1 ||
            Number(item.quantity) > 99
        ) {
            return jsonResponse(400, { error: 'Hay productos no válidos en la bolsa.' }, origin);
        }
        orderItems.push({
            product_id: item.productId.trim(),
            quantity: Number(item.quantity)
        });
    }

    const turnstileSecret = Deno.env.get('TURNSTILE_SECRET_KEY');
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!turnstileSecret || !supabaseUrl || !serviceRoleKey) {
        console.error('Guest order function is missing required server configuration.');
        return jsonResponse(503, { error: 'El servicio de pedidos no está configurado.' }, origin);
    }

    const verificationBody = new FormData();
    verificationBody.set('secret', turnstileSecret);
    verificationBody.set('response', turnstileToken);

    let verificationResponse: Response;
    try {
        verificationResponse = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
            method: 'POST',
            body: verificationBody
        });
    } catch (error) {
        console.error('Turnstile verification request failed:', error);
        return jsonResponse(502, { error: 'No se pudo verificar la protección anti-spam.' }, origin);
    }
    if (!verificationResponse.ok) {
        console.error('Turnstile verification returned HTTP status:', verificationResponse.status);
        return jsonResponse(502, { error: 'No se pudo verificar la protección anti-spam.' }, origin);
    }

    let verification: unknown;
    try {
        verification = await verificationResponse.json();
    } catch (error) {
        console.error('Turnstile returned invalid verification data:', error);
        return jsonResponse(502, { error: 'No se pudo verificar la protección anti-spam.' }, origin);
    }
    if (
        !isRecord(verification) ||
        verification.success !== true ||
        verification.hostname !== allowedHostname ||
        verification.action !== 'create_order'
    ) {
        return jsonResponse(403, { error: 'La verificación anti-spam ha caducado. Inténtalo de nuevo.' }, origin);
    }

    let orderResponse: Response;
    try {
        orderResponse = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/rest/v1/rpc/create_guest_store_order`, {
            method: 'POST',
            headers: {
                'apikey': serviceRoleKey,
                'Authorization': `Bearer ${serviceRoleKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                p_customer_name: customerName,
                p_customer_email: customerEmail,
                p_customer_phone: customerPhone,
                p_customer_address: customerAddress,
                p_items: orderItems,
                p_privacy_accepted: privacyAccepted
            })
        });
    } catch (error) {
        console.error('Supabase order request failed:', error);
        return jsonResponse(502, { error: 'No se pudo guardar el pedido en este momento.' }, origin);
    }

    if (!orderResponse.ok) {
        console.error('Supabase rejected the order request with HTTP status:', orderResponse.status);
        return orderResponse.status === 400
            ? jsonResponse(409, { error: 'No se pudo validar el pedido. Revisa los datos y la disponibilidad e inténtalo de nuevo.' }, origin)
            : jsonResponse(500, { error: 'No se pudo guardar el pedido en este momento.' }, origin);
    }

    let order: unknown;
    try {
        order = await orderResponse.json();
    } catch (error) {
        console.error('Supabase returned invalid order data:', error);
        return jsonResponse(502, { error: 'No se pudo confirmar el pedido guardado.' }, origin);
    }
    if (
        !isRecord(order) ||
        typeof order.orderId !== 'string' ||
        !Array.isArray(order.items) ||
        typeof order.total !== 'number'
    ) {
        console.error('Supabase returned an incomplete order response.');
        return jsonResponse(502, { error: 'No se pudo confirmar el pedido guardado.' }, origin);
    }

    return jsonResponse(200, order, origin);
});
