const bagButton = document.querySelector('.bag-button');
const bagCount = document.querySelector('#bag-count');
const registrationForm = document.getElementById('client-form');
const formMessage = document.getElementById('form-message');
const scrollButtons = document.querySelectorAll('[data-scroll]');
const clearBagButton = document.getElementById('clear-bag-button');
const loginForm = document.getElementById('form-login');
const searchInput = document.getElementById('search-input');
const searchForm = document.getElementById('search-form');
const cartModal = document.getElementById('cart-modal');
const cartItemsContainer = document.getElementById('cart-items');
const checkoutForm = document.getElementById('checkout-form');
const checkoutStatus = document.getElementById('checkout-status');
const checkoutConfigNotice = document.getElementById('checkout-config-notice');
const checkoutDemoNotice = document.querySelector('[data-checkout-demo-notice]');
const checkoutStartButton = document.querySelector('[data-start-checkout]');
const checkoutSubmitButton = checkoutForm.querySelector('[data-checkout-submit]');
const orderSuccess = document.getElementById('order-success');
const orderSuccessTitle = orderSuccess.querySelector('[data-order-success-title]');
const orderSuccessMessage = orderSuccess.querySelector('[data-order-success-message]');
const orderItemsList = orderSuccess.querySelector('[data-order-items]');
const orderSubtotalElement = orderSuccess.querySelector('[data-order-subtotal]');
const whatsappOrderLink = document.getElementById('whatsapp-order-link');
const receiptInput = checkoutForm.elements.paymentReceipt;
const receiptStatus = checkoutForm.querySelector('[data-receipt-status]');
const turnstileWidget = document.getElementById('turnstile-widget');
const productImageModal = document.getElementById('product-image-modal');
const productImageModalContent = productImageModal.querySelector('.product-image-modal-content');
const productImageModalCaption = productImageModal.querySelector('.product-image-modal-caption');
let catalogProducts = window.PERFUME_CATALOG;
let refreshFeaturedSlider = () => {};
let turnstileWidgetId = null;
let turnstileApiPromise = null;
let orderSubmitted = false;
let orderRequestPending = false;

if (!Array.isArray(catalogProducts)) {
    throw new Error('No se pudo cargar el catálogo de perfumes.');
}

const STORAGE_KEYS = {
    cart: 'perfumesCarvajalCart'
};

const supabaseConfig = window.SUPABASE_CONFIG || {};
const supabaseClient = supabaseConfig.url && supabaseConfig.anonKey
    ? window.supabase.createClient(supabaseConfig.url, supabaseConfig.anonKey)
    : null;
const checkoutDemoMode = supabaseConfig.checkoutMode === 'demo';
const checkoutEnabled = checkoutDemoMode || Boolean(
    supabaseClient &&
    supabaseConfig.ordersEnabled === true &&
    typeof supabaseConfig.turnstileSiteKey === 'string' &&
    supabaseConfig.turnstileSiteKey
);

checkoutForm.hidden = true;
checkoutConfigNotice.hidden = checkoutEnabled;
checkoutDemoNotice.hidden = !checkoutDemoMode;
turnstileWidget.hidden = checkoutDemoMode;
const checkoutEmailInput = checkoutForm.elements.customerEmail;
checkoutEmailInput.closest('label').hidden = checkoutDemoMode;
checkoutEmailInput.required = false;
receiptInput.closest('label').hidden = false;
receiptInput.disabled = false;
if (checkoutDemoMode) {
    checkoutForm.querySelector('[data-checkout-consent-text]').textContent =
        'Confirmo que entiendo que esto es solo una simulación: no se enviarán ni guardarán mis datos ni el comprobante.';
}
checkoutSubmitButton.textContent = checkoutDemoMode
    ? 'Confirmar pedido de prueba'
    : 'Guardar pedido y continuar por WhatsApp';

let cart = [];

const normalizeCart = (items) => {
    if (!Array.isArray(items)) {
        return [];
    }

    const normalizedCart = [];
    items.forEach((item) => {
        if (!item || typeof item.name !== 'string') {
            console.error('Se omitió un producto no válido de la bolsa guardada.');
            return;
        }

        const product = catalogProducts.find((catalogProduct) => catalogProduct.name === item.name);
        const quantity = item.quantity === undefined ? 1 : Number(item.quantity);
        if (!product || !Number.isFinite(product.price) || product.price < 0 ||
            !Number.isSafeInteger(quantity) || quantity <= 0) {
            console.error(`Se omitió un producto no disponible de la bolsa: ${item.name}`);
            return;
        }
        if (Number.isSafeInteger(product.stock) && quantity > product.stock) {
            console.error(`Se omitió un producto cuya cantidad supera el stock disponible: ${item.name}`);
            return;
        }

        const existingItem = normalizedCart.find((cartItem) => cartItem.name === product.name);
        if (existingItem) {
            existingItem.quantity += quantity;
        } else {
            normalizedCart.push({
                id: typeof product.id === 'string' ? product.id : item.id || '',
                name: product.name,
                price: product.price,
                quantity
            });
        }
    });

    return normalizedCart;
};

try {
    const storedCart = JSON.parse(localStorage.getItem(STORAGE_KEYS.cart) || '[]');
    cart = normalizeCart(storedCart);
} catch (error) {
    console.error('No se pudo cargar la bolsa:', error);
    cart = [];
}

const normalizeSearchText = (value) => value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

const categorySearchTerms = {
    hombre: 'perfumes para hombre masculino',
    mujer: 'perfumes para mujer femenino'
};

const productCategories = (product) => {
    if (Array.isArray(product.categories) && product.categories.length > 0) {
        return product.categories;
    }
    return product.category === 'unisex'
        ? ['hombre', 'mujer']
        : [product.category];
};

const renderCatalog = (query = '') => {
    const normalizedQuery = normalizeSearchText(query);
    let matchedProducts = 0;

    document.querySelectorAll('[data-catalog-category]').forEach((section) => {
        const category = section.dataset.catalogCategory;
        const categoryProducts = catalogProducts.filter((product) => productCategories(product).includes(category));
        const products = normalizedQuery
            ? categoryProducts.filter((product) => normalizeSearchText(
                `${product.name} ${product.description} ${categorySearchTerms[category] || category}`
            ).includes(normalizedQuery))
            : categoryProducts;
        const count = section.querySelector('[data-category-count]');
        const grid = section.querySelector('[data-product-grid]');

        matchedProducts += products.length;
        count.textContent = normalizedQuery
            ? `${products.length} de ${categoryProducts.length} perfumes`
            : `${categoryProducts.length} perfumes`;
        section.hidden = Boolean(normalizedQuery) && products.length === 0;
        grid.replaceChildren();

        products.forEach((product) => {
            const card = document.createElement('article');
            card.className = 'product-card';
            card.dataset.name = product.name;
            card.dataset.productId = typeof product.id === 'string' ? product.id : '';

            const hasPrice = Number.isFinite(product.price) && product.price >= 0;
            if (hasPrice) {
                card.dataset.price = String(product.price);
            }
            if (Number.isSafeInteger(product.stock)) {
                card.dataset.stock = String(product.stock);
            }

            if (product.image) {
                const imageTrigger = document.createElement('button');
                imageTrigger.className = 'product-image-trigger';
                imageTrigger.type = 'button';
                imageTrigger.setAttribute('aria-label', `Ampliar imagen de ${product.name}`);

                const image = document.createElement('img');
                image.className = 'product-image';
                image.src = product.image;
                image.alt = product.name;
                image.loading = 'lazy';
                imageTrigger.append(image);
                card.append(imageTrigger);
            } else {
                const imagePlaceholder = document.createElement('div');
                imagePlaceholder.className = 'product-placeholder';
                imagePlaceholder.textContent = 'Imagen próximamente';
                card.append(imagePlaceholder);
            }

            const title = document.createElement('h3');
            title.textContent = product.name;
            card.append(title);

            const description = document.createElement('p');
            description.className = 'product-description';
            description.textContent = product.description;
            card.append(description);

            const meta = document.createElement('div');
            meta.className = 'product-meta';

            const price = document.createElement(hasPrice ? 'strong' : 'span');
            price.className = hasPrice ? 'product-price' : 'product-price product-price--pending';
            price.textContent = hasPrice
                ? new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(product.price)
                : 'Precio próximamente';
            meta.append(price);

            const addButton = document.createElement('button');
            addButton.className = 'product-button';
            addButton.type = 'button';
            const outOfStock = Number.isSafeInteger(product.stock) && product.stock <= 0;
            addButton.textContent = !hasPrice ? 'Próximamente' : outOfStock ? 'Agotado' : 'Añadir';
            addButton.disabled = !hasPrice || outOfStock;
            meta.append(addButton);

            card.append(meta);
            grid.append(card);
        });
    });

    document.getElementById('catalog-no-results').hidden = matchedProducts > 0;
};

const loadStoreCatalog = async () => {
    if (!supabaseClient) {
        return;
    }

    const status = document.getElementById('catalog-sync-status');
    const { data, error } = await supabaseClient
        .from('store_products')
        .select('id, name, category, categories, description, image, price, stock')
        .eq('active', true)
        .eq('deleted', false)
        .order('name');

    if (error) {
        status.hidden = false;
        status.textContent = 'No se pudo actualizar el catálogo. Se muestra la lista inicial; avisa a la tienda si el problema continúa.';
        console.error('Error al cargar el catálogo de la tienda:', error);
        return;
    }

    if (data.length === 0) {
        status.hidden = false;
        status.textContent = 'El catálogo se mostrará con los cambios guardados cuando el administrador lo inicialice.';
        return;
    }

    catalogProducts = data.map((product) => ({
        ...product,
        price: product.price === null ? undefined : Number(product.price),
        stock: Number(product.stock)
    }));
    renderCatalog(searchInput.value);
    refreshFeaturedSlider();
    cart = normalizeCart(cart);
    updateBag();
    status.hidden = true;
};

const loadStoreContent = async () => {
    if (!supabaseClient) {
        return;
    }

    const { data, error } = await supabaseClient
        .from('store_content')
        .select('key, value')
        .in('key', ['hero_intro', 'manifesto_title', 'manifesto_text']);

    if (error) {
        const status = document.getElementById('store-content-status');
        status.hidden = false;
        status.textContent = 'No se pudo actualizar el contenido de la tienda.';
        console.error('Error al cargar el contenido de la tienda:', error);
        return;
    }

    data.forEach((entry) => {
        document.querySelectorAll('[data-store-content]').forEach((target) => {
            if (target.dataset.storeContent === entry.key) {
                target.textContent = entry.value;
            }
        });
    });
};

const featuredSlider = document.getElementById('featured-perfume-slider');
if (featuredSlider && catalogProducts.length > 0) {
    const featuredCard = featuredSlider.querySelector('[data-featured-card]');
    const featuredImage = featuredSlider.querySelector('[data-featured-image]');
    const featuredName = featuredSlider.querySelector('[data-featured-name]');
    const featuredPrice = featuredSlider.querySelector('[data-featured-price]');
    let featuredProducts = [];
    let featuredIndex = 0;
    const shuffleFeaturedProducts = () => {
        featuredProducts = [...catalogProducts];
        for (let index = featuredProducts.length - 1; index > 0; index--) {
            const randomIndex = Math.floor(Math.random() * (index + 1));
            [featuredProducts[index], featuredProducts[randomIndex]] = [featuredProducts[randomIndex], featuredProducts[index]];
        }
    };
    const showFeaturedProduct = (step = 0) => {
        if (featuredProducts.length === 0) {
            return;
        }
        featuredIndex = (featuredIndex + step + featuredProducts.length) % featuredProducts.length;
        const product = featuredProducts[featuredIndex];
        featuredName.textContent = product.name;
        featuredPrice.textContent = Number.isFinite(product.price)
            ? new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(product.price)
            : 'Precio próximamente';
        featuredCard.href = `#coleccion-${productCategories(product)[0] || 'hombre'}`;
        featuredImage.replaceChildren();

        if (product.image) {
            const image = document.createElement('img');
            image.src = product.image;
            image.alt = '';
            featuredImage.append(image);
        } else {
            featuredImage.textContent = 'DE';
        }
    };

    refreshFeaturedSlider = () => {
        shuffleFeaturedProducts();
        featuredIndex = 0;
        featuredSlider.hidden = featuredProducts.length === 0;
        showFeaturedProduct();
    };

    featuredSlider.querySelector('[data-featured-previous]').addEventListener('click', () => {
        showFeaturedProduct(-1);
    });
    featuredSlider.querySelector('[data-featured-next]').addEventListener('click', () => {
        showFeaturedProduct(1);
    });
    refreshFeaturedSlider();
    window.setInterval(() => showFeaturedProduct(1), 5000);
}

renderCatalog(searchInput.value);

searchInput.addEventListener('input', () => {
    renderCatalog(searchInput.value);
});

searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    renderCatalog(searchInput.value);

    if (searchInput.value.trim()) {
        document.getElementById('coleccion').scrollIntoView({ behavior: 'smooth' });
    }
});

document.querySelector('.catalog-categories').addEventListener('click', () => {
    if (searchInput.value) {
        searchInput.value = '';
        renderCatalog();
    }
});

const updateBag = () => {
    const itemCount = cart.reduce((total, item) => total + item.quantity, 0);
    bagCount.textContent = String(itemCount);
    const itemLabel = itemCount === 1 ? 'producto' : 'productos';
    bagButton.setAttribute('aria-label', `Abrir bolsa de compra, ${itemCount} ${itemLabel}`);
    bagButton.classList.toggle('is-selected', cart.length > 0);

    if (clearBagButton) {
        clearBagButton.hidden = cart.length === 0;
    }

    document.querySelectorAll('.product-card').forEach((card) => {
        const stock = Number(card.dataset.stock);
        if (!Number.isSafeInteger(stock)) {
            return;
        }

        const button = card.querySelector('.product-button');
        const quantity = cart.find((item) => item.name === card.dataset.name)?.quantity || 0;
        const unavailable = quantity >= stock;
        button.disabled = unavailable;
        button.textContent = unavailable ? 'Agotado' : 'Añadir';
    });

    renderCart();
    localStorage.setItem(STORAGE_KEYS.cart, JSON.stringify(cart));
};

const formatCurrency = (amount) => new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'EUR'
}).format(amount);

const createCartActionButton = (item, action, label, text) => {
    const button = document.createElement('button');
    button.className = 'cart-item-action';
    button.type = 'button';
    button.dataset.cartAction = action;
    button.dataset.productName = item.name;
    button.setAttribute('aria-label', `${label} ${item.name}`);
    button.textContent = text;
    if (action === 'increase') {
        const product = catalogProducts.find((catalogProduct) => catalogProduct.name === item.name);
        button.disabled = Number.isSafeInteger(product?.stock) && item.quantity >= product.stock;
    }
    return button;
};

const renderCart = () => {
    const emptyState = document.getElementById('cart-empty');
    const cartContent = document.getElementById('cart-content');
    const subtotalElement = document.getElementById('cart-subtotal');
    const isEmpty = cart.length === 0;

    if (isEmpty) {
        checkoutForm.hidden = true;
        checkoutForm.reset();
        receiptStatus.textContent = 'Imágenes JPG, PNG, WebP o GIF y archivos PDF, hasta 5 MB.';
        receiptStatus.dataset.error = 'false';
    }
    emptyState.hidden = !isEmpty;
    cartContent.hidden = isEmpty;
    checkoutStartButton.hidden = !checkoutEnabled || isEmpty || !checkoutForm.hidden || !orderSuccess.hidden;
    checkoutDemoNotice.hidden = !checkoutDemoMode || isEmpty || !orderSuccess.hidden;
    cartItemsContainer.replaceChildren();

    if (isEmpty) {
        subtotalElement.textContent = formatCurrency(0);
        return;
    }

    let subtotal = 0;
    cart.forEach((item) => {
        const product = catalogProducts.find((catalogProduct) => catalogProduct.name === item.name);
        const row = document.createElement('article');
        row.className = 'cart-item';

        const imageContainer = document.createElement('div');
        imageContainer.className = 'cart-item-image';
        if (product && product.image) {
            const image = document.createElement('img');
            image.src = product.image;
            image.alt = '';
            image.loading = 'lazy';
            imageContainer.append(image);
        } else {
            imageContainer.textContent = 'DE';
            imageContainer.setAttribute('aria-hidden', 'true');
        }

        const details = document.createElement('div');
        details.className = 'cart-item-details';

        const name = document.createElement('h3');
        name.textContent = item.name;

        const unitPrice = document.createElement('p');
        unitPrice.className = 'cart-item-unit-price';
        unitPrice.textContent = `${formatCurrency(item.price)} por unidad`;

        const controls = document.createElement('div');
        controls.className = 'cart-item-controls';
        controls.append(
            createCartActionButton(item, 'decrease', 'Reducir cantidad de', '−')
        );

        const quantity = document.createElement('span');
        quantity.className = 'cart-item-quantity';
        quantity.textContent = String(item.quantity);
        controls.append(quantity);
        controls.append(
            createCartActionButton(item, 'increase', 'Aumentar cantidad de', '+'),
            createCartActionButton(item, 'remove', 'Eliminar', 'Quitar')
        );

        details.append(name, unitPrice, controls);

        const lineTotal = document.createElement('strong');
        lineTotal.className = 'cart-item-total';
        lineTotal.textContent = formatCurrency(item.price * item.quantity);

        row.append(imageContainer, details, lineTotal);
        cartItemsContainer.append(row);
        subtotal += item.price * item.quantity;
    });

    subtotalElement.textContent = formatCurrency(subtotal);
};

document.getElementById('coleccion').addEventListener('click', (event) => {
    const imageTrigger = event.target.closest('.product-image-trigger');
    if (imageTrigger) {
        const image = imageTrigger.querySelector('.product-image');
        productImageModalContent.src = image.src;
        productImageModalContent.alt = image.alt;
        productImageModalCaption.textContent = image.alt;
        productImageModal.showModal();
        return;
    }

    const button = event.target.closest('.product-button');

    if (!button || button.disabled) {
        return;
    }

    const card = button.closest('.product-card');
    const existingItem = cart.find((item) => item.name === card.dataset.name);
    const stock = Number(card.dataset.stock);
    if (Number.isSafeInteger(stock) && existingItem && existingItem.quantity >= stock) {
        button.textContent = 'Agotado';
        button.disabled = true;
        return;
    }

    if (existingItem) {
        existingItem.quantity += 1;
    } else {
        cart.push({
            id: card.dataset.productId,
            name: card.dataset.name,
            price: Number(card.dataset.price),
            quantity: 1
        });
    }

    updateBag();
    button.textContent = 'Añadido';
    button.disabled = true;

    setTimeout(() => {
        const quantityInCart = cart.find((item) => item.name === card.dataset.name)?.quantity || 0;
        const stockReached = Number.isSafeInteger(stock) && quantityInCart >= stock;
        button.textContent = stockReached ? 'Agotado' : 'Añadir';
        button.disabled = stockReached;
    }, 700);
});

productImageModal.querySelector('.product-image-modal-close').addEventListener('click', () => {
    productImageModal.close();
});

productImageModal.addEventListener('click', (event) => {
    if (event.target === productImageModal) {
        productImageModal.close();
    }
});

bagButton.addEventListener('click', () => {
    orderSuccess.hidden = true;
    orderSubmitted = false;
    renderCart();
    cartModal.showModal();
    bagButton.setAttribute('aria-expanded', 'true');
});

cartModal.addEventListener('close', () => {
    bagButton.setAttribute('aria-expanded', 'false');
    if (orderSubmitted) {
        checkoutForm.reset();
        checkoutForm.hidden = true;
        checkoutConfigNotice.hidden = checkoutEnabled;
        orderSuccess.hidden = true;
        orderSubmitted = false;
        receiptStatus.textContent = 'Imágenes JPG, PNG, WebP o GIF y archivos PDF, hasta 5 MB.';
        receiptStatus.dataset.error = 'false';
        renderCart();
        resetTurnstile();
    }
});

cartModal.addEventListener('cancel', (event) => {
    if (orderRequestPending) {
        event.preventDefault();
    }
});

cartModal.addEventListener('click', (event) => {
    if (event.target === cartModal || event.target.closest('[data-close-cart]')) {
        if (orderRequestPending) {
            event.preventDefault();
            return;
        }
        cartModal.close();
    }
});

checkoutStartButton.addEventListener('click', () => {
    if (!checkoutEnabled || cart.length === 0) {
        return;
    }

    checkoutForm.hidden = false;
    checkoutStartButton.hidden = true;
    if (!checkoutDemoMode) {
        void initializeTurnstile();
    }
    checkoutForm.elements.customerName.focus();
});

checkoutForm.querySelector('[data-cancel-checkout]').addEventListener('click', () => {
    checkoutForm.hidden = true;
    checkoutStartButton.hidden = false;
    setCheckoutStatus('');
    resetTurnstile();
});

receiptInput.addEventListener('change', () => {
    const file = receiptInput.files[0];
    if (!file) {
        receiptStatus.textContent = 'Imágenes JPG, PNG, WebP o GIF y archivos PDF, hasta 5 MB.';
        receiptStatus.dataset.error = 'false';
        return;
    }
    const error = validateReceiptFile(file);
    receiptStatus.textContent = error || (checkoutDemoMode
        ? `Archivo seleccionado: ${file.name}. No se enviará en modo de prueba.`
        : `Archivo seleccionado: ${file.name}.`);
    receiptStatus.dataset.error = String(Boolean(error));
});

cartItemsContainer.addEventListener('click', (event) => {
    const button = event.target.closest('[data-cart-action]');
    if (!button) {
        return;
    }

    const item = cart.find((cartItem) => cartItem.name === button.dataset.productName);
    if (!item) {
        return;
    }

    if (button.dataset.cartAction === 'increase') {
        const product = catalogProducts.find((catalogProduct) => catalogProduct.name === item.name);
        if (Number.isSafeInteger(product?.stock) && item.quantity >= product.stock) {
            return;
        }
        item.quantity += 1;
    } else if (button.dataset.cartAction === 'decrease') {
        item.quantity -= 1;
        if (item.quantity <= 0) {
            cart = cart.filter((cartItem) => cartItem.name !== item.name);
        }
    } else if (button.dataset.cartAction === 'remove') {
        cart = cart.filter((cartItem) => cartItem.name !== item.name);
    }

    updateBag();
});

scrollButtons.forEach((button) => {
    button.addEventListener('click', () => {
        const target = document.querySelector(button.dataset.scroll);

        if (target) {
            target.scrollIntoView({ behavior: 'smooth' });
        }
    });
});

if (clearBagButton) {
    clearBagButton.addEventListener('click', () => {
        cart = [];
        updateBag();
    });
}

cartModal.querySelector('[data-clear-cart]').addEventListener('click', () => {
    cart = [];
    updateBag();
});

const setCheckoutStatus = (message, isError = false) => {
    checkoutStatus.textContent = message;
    checkoutStatus.dataset.error = String(isError);
};

const validateReceiptFile = (file) => {
    const acceptedTypes = new Set([
        'application/pdf',
        'image/gif',
        'image/jpeg',
        'image/png',
        'image/webp'
    ]);

    if (!acceptedTypes.has(file.type)) {
        return 'Selecciona una imagen JPG, PNG, WebP o GIF, o un archivo PDF.';
    }
    if (file.size === 0) {
        return 'El archivo seleccionado está vacío.';
    }
    if (file.size > 5 * 1024 * 1024) {
        return 'El archivo no puede superar los 5 MB.';
    }
    return '';
};

const loadTurnstile = () => {
    if (window.turnstile) {
        return Promise.resolve(window.turnstile);
    }
    if (turnstileApiPromise) {
        return turnstileApiPromise;
    }

    turnstileApiPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.onload = () => {
            if (window.turnstile) {
                resolve(window.turnstile);
            } else {
                reject(new Error('Turnstile no está disponible.'));
            }
        };
        script.onerror = () => reject(new Error('No se pudo cargar la protección anti-spam.'));
        document.head.append(script);
    });

    return turnstileApiPromise;
};

const initializeTurnstile = async () => {
    try {
        const turnstile = await loadTurnstile();
        if (turnstileWidgetId === null) {
            turnstileWidgetId = turnstile.render(turnstileWidget, {
                sitekey: supabaseConfig.turnstileSiteKey,
                action: 'create_order'
            });
        }
    } catch (error) {
        turnstileApiPromise = null;
        console.error('No se pudo iniciar Turnstile:', error);
        setCheckoutStatus('No se pudo cargar la protección anti-spam. Inténtalo más tarde.', true);
    }
};

const resetTurnstile = () => {
    if (window.turnstile && turnstileWidgetId !== null) {
        window.turnstile.reset(turnstileWidgetId);
    }
};

const buildWhatsAppOrderUrl = (order) => {
    const itemLines = order.items.map((item) =>
        `${item.quantity} × ${item.name} — ${formatCurrency(Number(item.price))}`
    );
    const message = [
        `Hola, quiero confirmar el pedido ${order.orderId}.`,
        '',
        ...itemLines,
        `Subtotal: ${formatCurrency(Number(order.total))}`,
        '',
        '¿Me confirman disponibilidad y coste de envío? Si pago por transferencia, enviaré el comprobante por este WhatsApp.'
    ].join('\n');

    return `https://wa.me/34672871309?text=${encodeURIComponent(message)}`;
};

const renderOrderSummary = (items, subtotal) => {
    orderItemsList.replaceChildren();
    items.forEach((item) => {
        const quantity = Number.isSafeInteger(item.quantity) && item.quantity > 0 ? item.quantity : 1;
        const unitPrice = Number.isFinite(Number(item.price)) ? Number(item.price) : 0;
        const name = typeof item.name === 'string' ? item.name : 'Producto';
        const listItem = document.createElement('li');
        listItem.textContent = `${quantity} × ${name} — ${formatCurrency(unitPrice * quantity)}`;
        orderItemsList.append(listItem);
    });
    orderSubtotalElement.textContent = formatCurrency(subtotal);
};

checkoutForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (orderRequestPending) {
        return;
    }
    const formData = new FormData(checkoutForm);
    const receiptFile = receiptInput.files[0];
    if (receiptFile) {
        const receiptError = validateReceiptFile(receiptFile);
        if (receiptError) {
            setCheckoutStatus(receiptError, true);
            return;
        }
    }
    if (checkoutDemoMode) {
        const demoItems = cart.map((item) => ({
            name: item.name,
            price: item.price,
            quantity: item.quantity
        }));
        const demoSubtotal = demoItems.reduce((total, item) => total + item.price * item.quantity, 0);
        renderOrderSummary(demoItems, demoSubtotal);
        document.getElementById('order-reference').textContent = `PRUEBA-${Date.now()}`;
        orderSuccessTitle.textContent = 'Pedido de prueba pendiente de confirmación';
        orderSuccessMessage.textContent =
            'Estado: pendiente de confirmación. Es solo una simulación: no se creó un pedido real y tus datos y archivos no se guardaron ni enviaron.';
        whatsappOrderLink.hidden = true;
        checkoutForm.hidden = true;
        orderSuccess.hidden = false;
        orderSubmitted = true;
        setCheckoutStatus('');
        cart = [];
        updateBag();
        return;
    }

    if (!checkoutEnabled || !supabaseClient || turnstileWidgetId === null || cart.length === 0) {
        setCheckoutStatus('El formulario todavía no está listo. Actualiza la página o inténtalo más tarde.', true);
        return;
    }

    const token = window.turnstile.getResponse(turnstileWidgetId);
    if (!token) {
        setCheckoutStatus('Completa la verificación anti-spam antes de continuar.', true);
        return;
    }

    checkoutSubmitButton.disabled = true;
    orderRequestPending = true;
    setCheckoutStatus('Guardando tu pedido…');

    const orderRequestBody = new FormData();
    orderRequestBody.set('order', JSON.stringify({
        customerName: formData.get('customerName'),
        customerEmail: formData.get('customerEmail'),
        customerPhone: formData.get('customerPhone'),
        customerAddress: formData.get('customerAddress'),
        privacyAccepted: formData.get('privacyAccepted') === 'on',
        turnstileToken: token,
        items: cart.map((item) => ({
            productId: item.id,
            quantity: item.quantity
        }))
    }));
    if (receiptFile) {
        orderRequestBody.set('receipt', receiptFile, receiptFile.name);
    }

    let data;
    let error;
    try {
        ({ data, error } = await supabaseClient.functions.invoke('create-guest-order', {
            body: orderRequestBody
        }));
    } catch (requestError) {
        console.error('Falló la comunicación con el servicio de pedidos:', requestError);
        checkoutSubmitButton.disabled = false;
        orderRequestPending = false;
        setCheckoutStatus('No se pudo conectar con la tienda. Inténtalo de nuevo.', true);
        resetTurnstile();
        return;
    }

    checkoutSubmitButton.disabled = false;
    orderRequestPending = false;
    if (error || !data || typeof data.orderId !== 'string' || !Array.isArray(data.items) || typeof data.total !== 'number') {
        console.error('No se pudo guardar el pedido:', error || data);
        let errorMessage = 'No se pudo registrar el pedido. Comprueba los productos e inténtalo de nuevo.';
        if (data && typeof data.error === 'string') {
            errorMessage = data.error;
        } else if (error?.context instanceof Response) {
            try {
                const responseBody = await error.context.clone().json();
                if (responseBody && typeof responseBody.error === 'string') {
                    errorMessage = responseBody.error;
                }
            } catch (parseError) {
                console.error('No se pudo leer el detalle del error del servicio:', parseError);
            }
        }
        setCheckoutStatus(errorMessage, true);
        resetTurnstile();
        return;
    }

    renderOrderSummary(data.items, data.total);
    document.getElementById('order-reference').textContent = data.orderId;
    orderSuccessTitle.textContent = 'Tu solicitud quedó registrada';
    orderSuccessMessage.textContent = receiptFile && data.receiptUploaded !== true
        ? 'Estado: pendiente de confirmación. El pedido se guardó, pero el comprobante no pudo guardarse; envíalo por WhatsApp para completar la revisión.'
        : receiptFile
            ? 'Estado: pendiente de confirmación. El comprobante quedó adjunto; la tienda revisará el pago, disponibilidad y coste de envío.'
            : 'Estado: pendiente de confirmación. Envía el resumen por WhatsApp; la tienda confirmará disponibilidad y coste de envío.';
    whatsappOrderLink.href = buildWhatsAppOrderUrl(data);
    whatsappOrderLink.hidden = false;
    checkoutForm.hidden = true;
    orderSuccess.hidden = false;
    orderSubmitted = true;
    setCheckoutStatus('');
    cart = [];
    updateBag();
});

function mostrarModalLogin() {
    const modal = document.getElementById('modal-login');

    if (modal) {
        modal.style.display = 'flex';
        document.getElementById('login-email')?.focus();
    }
}

function cerrarModalLogin() {
    const modal = document.getElementById('modal-login');

    if (modal) {
        modal.style.display = 'none';
    }
}

async function actualizarSesion(user) {
    const usuarioDesconectado = document.getElementById('usuario-desconectado');
    const usuarioConectado = document.getElementById('usuario-connected');
    const textoNombre = document.getElementById('nombre-usuario-pantalla');
    const mobileAccountButton = document.querySelector('[data-mobile-account]');

    if (!usuarioDesconectado || !usuarioConectado || !textoNombre) {
        return;
    }

    if (mobileAccountButton) {
        mobileAccountButton.dataset.authenticated = String(Boolean(user));
        mobileAccountButton.setAttribute('aria-label', user ? 'Cerrar sesión' : 'Iniciar sesión');
        mobileAccountButton.querySelector('.nav-label').textContent = user ? 'Salir' : 'Entrar';
    }

    if (user) {
        const nombre = user.user_metadata?.name || user.email;
        usuarioDesconectado.style.display = 'none';
        usuarioConectado.style.display = 'flex';
        textoNombre.style.display = 'inline-flex';
        textoNombre.textContent = `¡Bienvenido, ${nombre}!`;
    } else {
        usuarioDesconectado.style.display = 'flex';
        usuarioConectado.style.display = 'none';
        textoNombre.style.display = 'none';
        textoNombre.textContent = '';
    }
}

async function comprobarSesion() {
    if (!supabaseClient) {
        await actualizarSesion(null);
        return;
    }

    const { data, error } = await supabaseClient.auth.getSession();

    if (error) {
        console.error('Error al comprobar la sesión:', error);
        await actualizarSesion(null);
        return;
    }

    await actualizarSesion(data.session?.user || null);
}

if (supabaseClient) {
    supabaseClient.auth.onAuthStateChange((_event, session) => {
        actualizarSesion(session?.user || null);
    });
}

async function cerrarSesion() {
    if (!supabaseClient) {
        await actualizarSesion(null);
        return;
    }

    const { error } = await supabaseClient.auth.signOut();

    if (error) {
        console.error('Error al cerrar sesión:', error);
        formMessage.textContent = 'No se pudo cerrar la sesión. Inténtalo de nuevo.';
        return;
    }

    cerrarModalLogin();
    await actualizarSesion(null);
}

registrationForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    if (!supabaseClient) {
        formMessage.textContent = 'El registro no está disponible en este momento.';
        return;
    }

    const formData = new FormData(registrationForm);
    const name = formData.get('name').toString().trim();
    const email = formData.get('email').toString().trim().toLowerCase();
    const phone = formData.get('phone').toString().trim();
    const password = formData.get('password').toString();
    const confirmPassword = formData.get('confirmPassword').toString();

    if (!name || !email || !phone || !password || !confirmPassword) {
        formMessage.textContent = 'Completa todos los campos para continuar.';
        return;
    }

    if (password.length < 6) {
        formMessage.textContent = 'La contraseña debe tener al menos 6 caracteres.';
        return;
    }

    if (password !== confirmPassword) {
        formMessage.textContent = 'Las contraseñas no coinciden.';
        registrationForm.elements.confirmPassword.focus();
        return;
    }

    const submitButton = registrationForm.querySelector('button[type="submit"]');
    submitButton.disabled = true;

    try {
        const { data, error } = await supabaseClient.auth.signUp({
            email,
            password,
            options: {
                data: {
                    name,
                    phone
                }
            }
        });

        if (error) {
            const message = error.message.toLowerCase();

            if (message.includes('already registered')) {
                formMessage.textContent = 'Este email ya está registrado.';
            } else if (message.includes('password')) {
                formMessage.textContent = 'La contraseña no cumple los requisitos.';
            } else if (message.includes('email')) {
                formMessage.textContent = 'Escribe un email válido.';
            } else {
                formMessage.textContent = 'No se pudo crear la cuenta.';
            }

            console.error('Error al crear la cuenta:', error);
            return;
        }

        if (!data.user) {
            formMessage.textContent = 'Cuenta creada. Revisa tu email para confirmarla.';
            registrationForm.reset();
            return;
        }

        if (!data.session) {
            formMessage.textContent = 'Cuenta creada. Revisa tu email para confirmarla antes de iniciar sesión.';
            registrationForm.reset();
            return;
        }

        await actualizarSesion(data.user);

        const { error: profileError } = await supabaseClient
            .from('clients')
            .insert([{ name, email, phone }]);

        if (profileError) {
            console.error('Error al guardar el perfil:', profileError);
            formMessage.textContent = 'La cuenta se creó, pero no se pudieron guardar los datos adicionales.';
            return;
        }

        formMessage.textContent = 'Cliente registrado correctamente.';
        registrationForm.reset();
    } catch (error) {
        console.error('Error de conexión con Supabase:', error);
        formMessage.textContent = 'No se pudo conectar con el servidor. Inténtalo de nuevo.';
    } finally {
        submitButton.disabled = false;
    }
});

if (loginForm) {
    loginForm.addEventListener('submit', async (event) => {
        event.preventDefault();

        if (!supabaseClient) {
            alert('El inicio de sesión no está disponible en este momento.');
            return;
        }

        const email = document.getElementById('login-email').value.trim().toLowerCase();
        const password = document.getElementById('login-password').value;

        const { data, error } = await supabaseClient.auth.signInWithPassword({
            email,
            password
        });

        if (error) {
            console.error('Error al iniciar sesión:', error);

            if (error.message.toLowerCase().includes('invalid login')) {
                alert('Email o contraseña incorrectos.');
            } else if (error.message.toLowerCase().includes('confirm')) {
                alert('Confirma tu email antes de iniciar sesión.');
            } else {
                alert('No se pudo iniciar sesión.');
            }

            return;
        }

        await actualizarSesion(data.user);
        cerrarModalLogin();
    });
}

const menuButton = document.getElementById('btn-hamburguesa');
const bottomMenuButton = document.getElementById('bottom-btn-hamburguesa');
const mobileAccountButton = document.querySelector('[data-mobile-account]');
const menu = document.getElementById('menu-principal');

mobileAccountButton?.addEventListener('click', (event) => {
    event.preventDefault();
    if (mobileAccountButton.dataset.authenticated === 'true') {
        void cerrarSesion();
    } else {
        mostrarModalLogin();
    }
});

const toggleMenu = (event) => {
    event.preventDefault();
    event.stopPropagation();
    menu?.classList.toggle('activo');
};

menuButton?.addEventListener('click', toggleMenu);
bottomMenuButton?.addEventListener('click', toggleMenu);

document.addEventListener('click', (event) => {
    if (
        menu?.classList.contains('activo') &&
        !menu.contains(event.target) &&
        event.target !== menuButton &&
        event.target !== bottomMenuButton
    ) {
        menu.classList.remove('activo');
    }
});

function cerrarMenu() {
    document.getElementById('menu-principal')?.classList.remove('activo');
}

const initializeCustomerChat = () => {
    const launcher = document.querySelector('[data-open-chat]');
    if (!launcher) {
        return;
    }

    const modal = document.getElementById('customer-chat-modal');
    const status = modal.querySelector('[data-chat-status]');
    const messagesContainer = modal.querySelector('[data-chat-messages]');
    const chatForm = modal.querySelector('[data-chat-form]');
    const loginButton = modal.querySelector('[data-chat-login]');
    const unreadBadge = launcher.querySelector('[data-chat-unread]');
    const notificationButton = modal.querySelector('[data-enable-chat-notifications]');
    const notificationStatus = modal.querySelector('[data-chat-notification-status]');
    let user = null;
    let conversation = null;
    let channel = null;
    let channelConversationId = null;
    let unreadCount = 0;

    const updateUnreadBadge = () => {
        unreadBadge.hidden = unreadCount === 0;
        unreadBadge.textContent = unreadCount > 9 ? '9+' : String(unreadCount);
        launcher.setAttribute(
            'aria-label',
            unreadCount > 0
                ? `Abrir chat interno con Dubai Essences, ${unreadCount} mensajes sin leer`
                : 'Abrir chat interno con Dubai Essences'
        );
    };

    const updateNotificationControls = () => {
        if (!('Notification' in window)) {
            notificationButton.hidden = true;
            notificationStatus.textContent = 'Este navegador no admite notificaciones del sistema.';
            return;
        }

        notificationButton.hidden = Notification.permission !== 'default';
        notificationStatus.textContent = Notification.permission === 'granted'
            ? 'Notificaciones del navegador activadas.'
            : Notification.permission === 'denied'
                ? 'Las notificaciones están bloqueadas en los ajustes del navegador.'
                : '';
    };

    const notifyIncomingMessage = () => {
        if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted') {
            return;
        }

        try {
            const notification = new Notification('Nuevo mensaje de Dubai Essences', {
                body: 'Tienes una nueva respuesta en el chat.',
                tag: 'dubai-essences-customer-chat'
            });
            notification.onclick = () => {
                window.focus();
                if (!modal.open) {
                    modal.showModal();
                }
                unreadCount = 0;
                updateUnreadBadge();
            };
        } catch (error) {
            console.error('No se pudo mostrar la notificación del chat:', error);
        }
    };

    const removeConversationChannel = async () => {
        if (channel) {
            await supabaseClient.removeChannel(channel);
            channel = null;
        }
        channelConversationId = null;
    };

    const loadMessages = async () => {
        if (!conversation) {
            return;
        }

        const { data, error } = await supabaseClient
            .from('store_messages')
            .select('id, sender_id, body, created_at')
            .eq('conversation_id', conversation.id)
            .order('created_at');

        if (error) {
            status.textContent = 'No se pudieron cargar los mensajes. Inténtalo de nuevo más tarde.';
            console.error('Error al cargar los mensajes del cliente:', error);
            return;
        }

        messagesContainer.replaceChildren();
        data.forEach((message) => {
            const item = document.createElement('article');
            item.className = `chat-message ${message.sender_id === user.id ? 'chat-message--customer' : 'chat-message--admin'}`;
            const body = document.createElement('div');
            body.textContent = message.body;
            const sender = document.createElement('small');
            sender.textContent = message.sender_id === user.id ? 'Tú' : 'Tienda';
            item.append(body, sender);
            messagesContainer.append(item);
        });
        messagesContainer.scrollTop = messagesContainer.scrollHeight;
    };

    const startConversation = async (currentUser) => {
        const { data: existing, error: lookupError } = await supabaseClient
            .from('store_conversations')
            .select('id')
            .eq('customer_id', currentUser.id)
            .maybeSingle();

        if (lookupError) {
            status.textContent = 'No se pudo abrir la conversación.';
            console.error('Error al buscar conversación:', lookupError);
            return;
        }

        if (existing) {
            conversation = existing;
        } else {
            const { data: created, error: createError } = await supabaseClient
                .from('store_conversations')
                .insert({ customer_id: currentUser.id })
                .select('id')
                .single();

            if (createError) {
                status.textContent = 'No se pudo iniciar el chat. Inténtalo de nuevo más tarde.';
                console.error('Error al crear conversación:', createError);
                return;
            }
            conversation = created;
        }

        status.textContent = '';
        await loadMessages();
        subscribeToConversation();
        return true;
    };

    const subscribeToConversation = () => {
        if (!user || !conversation || channelConversationId === conversation.id) {
            return;
        }
        if (channel) {
            void supabaseClient.removeChannel(channel);
            channel = null;
        }

        channelConversationId = conversation.id;
        channel = supabaseClient
            .channel(`customer-chat-${conversation.id}`)
            .on('postgres_changes', {
                event: 'INSERT',
                schema: 'public',
                table: 'store_messages',
                filter: `conversation_id=eq.${conversation.id}`
            }, (payload) => {
                if (user && payload.new.sender_id !== user.id) {
                    if (!modal.open) {
                        unreadCount += 1;
                        updateUnreadBadge();
                    }
                    notifyIncomingMessage();
                }
                void loadMessages();
            })
            .subscribe((connectionStatus) => {
                if (connectionStatus === 'CHANNEL_ERROR' || connectionStatus === 'TIMED_OUT') {
                    status.textContent = 'La conexión en tiempo real se interrumpió. Recarga el chat para actualizarlo.';
                }
            });
    };

    const syncCustomerSession = async (currentUser) => {
        if (!currentUser) {
            user = null;
            conversation = null;
            unreadCount = 0;
            updateUnreadBadge();
            await removeConversationChannel();
            return;
        }
        if (user?.id === currentUser.id && conversation) {
            return;
        }

        await removeConversationChannel();
        user = currentUser;
        conversation = null;
        const { data, error } = await supabaseClient
            .from('store_conversations')
            .select('id')
            .eq('customer_id', currentUser.id)
            .maybeSingle();

        if (error) {
            console.error('No se pudo preparar la notificación del chat:', error);
            return;
        }
        if (data) {
            conversation = data;
            subscribeToConversation();
        }
    };

    updateUnreadBadge();
    updateNotificationControls();
    notificationButton.addEventListener('click', async () => {
        try {
            await Notification.requestPermission();
            updateNotificationControls();
        } catch (error) {
            console.error('No se pudo solicitar permiso para notificaciones:', error);
            notificationStatus.textContent = 'No se pudo activar las notificaciones del navegador.';
        }
    });

    if (supabaseClient) {
        supabaseClient.auth.onAuthStateChange((_event, session) => {
            void syncCustomerSession(session?.user || null);
        });
        void (async () => {
            const { data, error } = await supabaseClient.auth.getSession();
            if (error) {
                console.error('No se pudo comprobar la sesión para notificaciones del chat:', error);
                return;
            }
            await syncCustomerSession(data.session?.user || null);
        })();
    }

    launcher.addEventListener('click', async () => {
        messagesContainer.replaceChildren();
        chatForm.hidden = true;
        loginButton.hidden = true;
        conversation = null;

        if (!supabaseClient) {
            status.textContent = 'El chat no está disponible en este momento.';
            modal.showModal();
            return;
        }

        const { data, error } = await supabaseClient.auth.getSession();
        if (error) {
            status.textContent = 'No se pudo comprobar tu sesión.';
            console.error('Error al comprobar sesión del chat:', error);
            modal.showModal();
            return;
        }

        if (!data.session) {
            status.textContent = 'Inicia sesión para comenzar una conversación privada con la tienda.';
            loginButton.hidden = false;
            modal.showModal();
            return;
        }

        user = data.session.user;
        chatForm.hidden = false;
        status.textContent = 'Cargando conversación…';
        modal.showModal();
        unreadCount = 0;
        updateUnreadBadge();
        const started = await startConversation(user);
        if (!started) {
            chatForm.hidden = true;
        }
    });

    loginButton.addEventListener('click', () => {
        modal.close();
        mostrarModalLogin();
    });

    modal.querySelector('[data-close-chat]').addEventListener('click', () => modal.close());
    modal.addEventListener('click', (event) => {
        if (event.target === modal) {
            modal.close();
        }
    });
    chatForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const body = chatForm.elements.message.value.trim();
        if (!body || !user || !conversation) {
            return;
        }

        const submitButton = chatForm.querySelector('[type="submit"]');
        submitButton.disabled = true;
        const { error } = await supabaseClient.from('store_messages').insert({
            conversation_id: conversation.id,
            sender_id: user.id,
            body
        });
        submitButton.disabled = false;

        if (error) {
            status.textContent = 'No se pudo enviar el mensaje. Inténtalo de nuevo.';
            console.error('Error al enviar mensaje del cliente:', error);
            return;
        }

        chatForm.reset();
        await loadMessages();
    });
};

document.addEventListener('DOMContentLoaded', () => {
    comprobarSesion();
    updateBag();
    loadStoreCatalog();
    loadStoreContent();
    initializeCustomerChat();

    const copyIbanButton = document.querySelector('[data-copy-iban]');
    const ibanInput = document.getElementById('store-iban');
    const copyStatus = document.querySelector('[data-iban-copy-status]');
    if (copyIbanButton && ibanInput && copyStatus) {
        copyIbanButton.addEventListener('click', async () => {
            const iban = ibanInput.value.replace(/\s+/g, '');
            try {
                if (!navigator.clipboard || !window.isSecureContext) {
                    throw new Error('El portapapeles no está disponible en este contexto.');
                }
                await navigator.clipboard.writeText(iban);
                copyStatus.textContent = 'IBAN copiado al portapapeles.';
            } catch (error) {
                try {
                    ibanInput.focus();
                    ibanInput.select();
                    if (document.execCommand('copy')) {
                        copyStatus.textContent = 'IBAN copiado al portapapeles.';
                        return;
                    }
                } catch (fallbackError) {
                    console.error('No se pudo copiar el IBAN:', fallbackError);
                }
                copyStatus.textContent = 'No se pudo copiar automáticamente. Selecciona el IBAN para copiarlo.';
                console.error('No se pudo copiar el IBAN:', error);
            }
        });
    }
});
