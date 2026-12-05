/**
 * Traducción inglesa de los avisos guardados.
 *
 * Las CLAVES son el texto tal cual se guardó en la base de datos (en español):
 * no se traducen nunca, porque son las cadenas que hay que reconocer. Solo se
 * traducen los valores. Por el mismo motivo las expresiones regulares de
 * `BODY_RULES_EN` se copian literalmente de `notification-locale.ts`: se
 * ejecutan contra el texto guardado (español) y lo único que cambia es la
 * cadena de reemplazo, que mantiene los mismos `$1`, `$2` en el mismo orden.
 */

export const TITLES_EN: Record<string, string> = {
  "Solicitud no aceptada": "Request not accepted",
  "Votación de la próxima lectura": "Vote on the next reading",
  "Tu solicitud ha expirado": "Your request has expired",
  "Un comentario tuyo se ha ocultado": "One of your comments has been hidden",
  "Un mensaje tuyo del foro se ha ocultado": "One of your forum posts has been hidden",
  "Tu mensaje del foro vuelve a estar visible": "Your forum post is visible again",
  "Tu comentario vuelve a estar visible": "Your comment is visible again",
  "Intercambio cancelado por moderación": "Swap cancelled by moderation",
  "Solicitud cerrada por moderación": "Request closed by moderation",
  "Tu ejemplar se ha retirado temporalmente": "Your copy has been temporarily withdrawn",
  "Tu ejemplar vuelve a estar publicado": "Your copy is published again",
  "Tu cuenta vuelve a estar activa": "Your account is active again",
  "Nueva solicitud de intercambio": "New swap request",
  "Intercambio completado": "Swap completed",
  "Confirma la entrega": "Confirm the handover",
  "Confirma la recepción": "Confirm receipt",
  "Recordatorio: falta confirmar la entrega": "Reminder: handover not confirmed",
  "Recordatorio: falta confirmar la recepción": "Reminder: receipt not confirmed",
  "La otra parte ha respondido a la incidencia": "The other person replied to the incident",
  "Incidencia cerrada": "Incident closed",
  "Incidencia resuelta: intercambio cancelado": "Incident resolved: swap cancelled",
  "Han aceptado tu solicitud": "Your request was accepted",
  "Han rechazado tu solicitud": "Your request was rejected",
  "Intercambio cancelado": "Swap cancelled",
  "Intercambio actualizado": "Swap updated",
  "Punto de entrega actualizado": "Handover point updated",
  "Nuevo mensaje en tu intercambio": "New message in your swap",
  "Nuevo mensaje directo": "New direct message",
  "Nueva valoración": "New rating",
  "Tu informe de metadatos se ha revisado": "Your metadata report has been reviewed",
  "Un libro que buscas ya está disponible": "A book you are looking for is now available",
  "Nueva clave de cifrado en tu cuenta": "New encryption key in your account",
  "Cambio de clave de cifrado": "Encryption key changed",
};

/** Cuerpos con partes variables: mismas expresiones que la versión alemana. */
export const BODY_RULES_EN: Array<[RegExp, string]> = [
  [/^Novedades en (.+)$/, "News in $1"],
  [/^(.+) te ha escrito\.$/, "$1 wrote to you."],
  [/^«(.+)» te lo presta (.+)\.$/, "“$1” is being lent to you by $2."],
  [/^Has prestado «(.+)» a (.+)\.$/, "You lent “$1” to $2."],
  [/^«(.+)» acaba de publicarse en (.+)\.$/, "“$1” was just published in $2."],
  [/^(.+) se ha unido a «(.+)»\.$/, "$1 joined “$2”."],
  [/^(.+) quiere entrar en «(.+)»\.$/, "$1 wants to join “$2”."],
  [/^Ya formas parte de «(.+)»\. La conversación está en el hilo del libro\.$/, "You are now part of “$1”. The conversation is in the book thread."],
  [/^Te han cedido «(.+)»\. Ya puedes cambiar la lectura y los encuentros\.$/, "“$1” has been handed over to you. You can now change the reading and the meetings."],
  [/^«(.+)» ya tiene otra persona al frente\.$/, "“$1” now has someone else in charge."],
  [/^(.+) te invita a «(.+)»\.$/, "$1 invites you to “$2”."],
  [/^«(.+)»: (.+)$/, "“$1”: $2"],
  [/^Nadie respondió a tu solicitud de «(.+)»\.$/, "Nobody replied to your request for “$1”."],
  [/^El ejemplar «(.+)» se ha retirado mientras se revisa\.$/, "The copy “$1” has been withdrawn while it is being reviewed."],
  [/^«(.+)» queda oculto mientras el equipo revisa una denuncia\.$/, "“$1” stays hidden while the team reviews a report."],
  [/^«(.+)» se ha restablecido tras la revisión\.$/, "“$1” has been restored after the review."],
  [/^(.+) quiere leer «(.+)»\.$/, "$1 wants to read “$2”."],
  [/^«(.+)» · La otra parte ya ha confirmado\. Cuando lo recibas, confírmalo también\.$/, "“$1” · The other person has already confirmed. Confirm it too once you receive it."],
  [/^«(.+)» · Ya se ha entregado\. Cuando lo tengas, confirma que lo has recibido\.$/, "“$1” · It has already been handed over. Confirm receipt once you have the book."],
  [/^«(.+)» · Ya se ha confirmado la recepción\. Confirma tú la entrega para cerrar el intercambio\.$/, "“$1” · Receipt has already been confirmed. Confirm your handover to close the exchange."],
  [/^«(.+)» · Lleváis unos días sin confirmar la entrega\. Si ya lo has entregado o enviado, confírmalo para cerrar el intercambio\.$/, "“$1” · You haven't confirmed the handover for a few days. If you have already handed over or sent the book, confirm it to close the exchange."],
  [/^«(.+)» · Lleváis unos días sin confirmar la recepción\. Si ya tienes el libro, confirma que lo has recibido\.$/, "“$1” · You haven't confirmed receipt for a few days. If you already have the book, confirm receipt."],
  [/^«(.+)» · Moderación revisará las dos versiones\.$/, "“$1” · Moderation will review both versions."],
  [/^«(.+)» · La moderación no ha encontrado motivos para cancelar el intercambio\. Podéis seguir\.$/, "“$1” · Moderation found no reason to cancel the exchange. You can continue."],
  [/^«(.+)» · La moderación ha cerrado la incidencia\.$/, "“$1” · Moderation has closed the incident."],
  [/^«(.+)» · La moderación ha revisado la incidencia y ha cancelado el intercambio\.$/, "“$1” · Moderation reviewed the incident and cancelled the exchange."],
  [/^«(.+)» · Punto de entrega: (.+)$/, "“$1” · Handover point: $2"],
  [/^«(.+)»$/, "“$1”"],
  [/^(.+) te ha escrito\. Abre la conversación para leerlo\.$/, "$1 wrote to you. Open the conversation to read it."],
  [/^(.+) te ha valorado con (\d+)\/5\.$/, "$1 rated you $2/5."],
  [/^La lectura va por el (\d+)%\.$/, "The reading is at $1%."],
  [/^«(.+)» se reúne el (.+)\.$/, "“$1” meets on $2."],
  [/^(.+) empezó a seguirte$/, "$1 started following you"],
  [/^(.+) respondió a tu comentario$/, "$1 replied to your comment"],
  [/^(.+) respondió a tu mensaje$/, "$1 replied to your message"],
  [/^«(.+)» te pide que elijas entre (\d+) libros\.$/, "“$1” asks you to choose between $2 books."],
];

export const STATIC_BODIES_EN: Record<string, string> = {
  "Lo ha retirado el equipo de moderación tras una revisión.": "The moderation team removed it after a review.",
  "Se ha restablecido tras la revisión.": "It has been restored after the review.",
  "Puedes volver a entrar y publicar ejemplares.": "You can sign in again and list copies.",
  "Tu apelación se ha estimado y la suspensión se ha levantado.": "Your appeal was upheld and the suspension has been lifted.",
  "Verás sus novedades en la pestaña «Siguiendo» de la comunidad.": "You will see their updates in the “Following” tab of the community.",
  "Se ha activado una clave distinta en otro dispositivo. Revisa que seas tú.": "A different key was activated on another device. Check that it was you.",
  "La persona con la que hablabas ha cambiado su clave. Confirma la nueva huella antes de enviar mensajes.": "The person you were talking to has changed their key. Confirm the new fingerprint before sending messages.",
  "Tienes un mensaje nuevo.": "You have a new message.",
};
