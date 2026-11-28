// Clicks every pick button ([data-field] inside #picks) with a real click and checks the setting
// changed to the button's data-value. Re-queries after each click because the panel re-renders.
// Returns "buttons=N wrong=M". Assumes the page exposes `settings` and stores picks in
// data-field / data-value (JSON). Adapt the selector for another prototype.
(function clickAllPicks() {
  var wrong = [];
  var count = document.querySelectorAll('#picks [data-field]').length;
  for (var i = 0; i < count; i++) {
    var button = document.querySelectorAll('#picks [data-field]')[i];
    var field = button.dataset.field;
    var value = JSON.parse(button.dataset.value);
    button.click();
    if (field !== 'preset' && JSON.stringify(settings[field]) !== JSON.stringify(value)) {
      wrong.push(field + '=' + button.dataset.value);
    }
  }
  return 'buttons=' + count + ' wrong=' + wrong.length + (wrong.length ? ' ' + wrong.join(' ') : '');
})()
