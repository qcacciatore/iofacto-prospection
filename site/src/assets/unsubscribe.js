// Désinscription : rien n'est envoyé à l'ouverture de la page (les antivirus de
// messagerie ouvrent les liens) ; l'opposition n'est enregistrée qu'au clic.
(function () {
  var endpoint = document.currentScript.getAttribute("data-endpoint");
  var token = new URLSearchParams(location.search).get("t") || "";
  var $ = function (id) { return document.getElementById(id); };
  var show = function (id) { ["ask", "done", "error", "nolink"].forEach(function (k) { $(k).hidden = k !== id; }); };

  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) { show("nolink"); return; }
  // Le jeton n'a plus à rester visible dans la barre d'adresse ni dans l'historique.
  history.replaceState(null, "", location.pathname);
  show("ask");

  $("confirm").addEventListener("click", function () {
    var btn = $("confirm");
    btn.disabled = true;
    btn.textContent = "Enregistrement…";
    fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ t: token }),
    })
      .then(function (r) { return r.json().then(function (b) { return r.ok && b.ok; }); })
      .then(function (ok) { show(ok ? "done" : "error"); })
      .catch(function () { show("error"); })
      .finally(function () { btn.disabled = false; btn.textContent = "Confirmer ma désinscription"; });
  });
})();
