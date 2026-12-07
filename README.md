# Despensa del campo

PWA estática para saber qué comida hay en el campo (Tengo) y qué hay que comprar (Comprar).

## Uso
- Escribe un producto y pulsa Intro: va a la pestaña abierta. Las sugerencias salen de productos ya usados.
- En **Tengo**, toca un producto cuando se acabe: pasa a **Comprar**.
- En **Comprar**, toca lo que hayas comprado: pasa a **Tengo**.
- ✕ lo quita de ambas listas (queda como "habitual" para añadirlo con un toque).
- Cada acción tiene **Deshacer** durante 4 s.
- Funciona sin cobertura: guarda en el móvil y sube los cambios cuando vuelve la red.

## Montaje (una vez)
1. Repo **público** `despensa` con estos ficheros → Settings → Pages → Deploy from branch `main` / root.
   URL: `https://<usuario>.github.io/despensa/`.
2. Repo **privado** `despensa-datos` (vacío, con un README para que exista la rama `main`). Aquí vivirá `data.json`.
   Separarlo evita que tu lista sea pública (Pages gratis exige repo público).
3. Token: GitHub → Settings → Developer settings → Fine-grained tokens → Generate.
   - Repository access: *Only select repositories* → `despensa-datos`.
   - Permissions → Contents: **Read and write**. Nada más.
   - Caducidad: la más larga que te deje; cuando caduque, se genera otro y se pega en ⚙︎.
4. En cada iPhone: abrir la URL en Safari → Compartir → **Añadir a pantalla de inicio**.
   Abrir la app **desde el icono** y en ⚙︎ poner `usuario/despensa-datos` y el token.
   (iOS guarda los datos de la app instalada separados de Safari, por eso se configura dentro.)

## Cómo sincroniza
`data.json` guarda cada producto con su estado y la hora del último cambio. Al sincronizar se lee el
fichero, se fusiona producto a producto (gana el cambio más reciente) y se escribe con el `sha` leído;
si otro móvil escribió en medio, GitHub lo rechaza y se repite la lectura + fusión. Cada cambio es un
commit en el repo de datos, así que tienes historial completo.
