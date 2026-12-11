// Cluster list loader for useful-links page
$(document).ready(function () {
    if ($('#m-getting-starteduseful-links').hasClass('active')) {
        $.ajax({
            url: window.HUGO_PARAMS.api_v1_url + '/api/v1/clusters',
            dataType: 'jsonp',
            success: function (res) {
                var items = (res.data || []).slice();
                var coreIdx = items.findIndex(function (item) { return item['cluster'] === 'core-ci'; });
                var appIdx = items.findIndex(function (item) { return item['cluster'] === 'app.ci'; });
                if (coreIdx >= 0 && appIdx >= 0 && coreIdx !== appIdx + 1) {
                    var core = items.splice(coreIdx, 1)[0];
                    appIdx = items.findIndex(function (item) { return item['cluster'] === 'app.ci'; });
                    items.splice(appIdx + 1, 0, core);
                }
                $.each(items, function (index, item) {
                    if (item['error']) {
                        $('#ul_clusters').append($('<li>').append(`${item['cluster']}: ${item['error']}`));
                        return;
                    }
                    var description = `${item['product']} ${item['version']} cluster on ${item['cloud']}`;
                    if (item['cluster'] === 'app.ci') {
                        description = `${description} containing release-controller, registry and ART related images.`;
                    } else if (item['cluster'] === 'core-ci') {
                        description = `${description} containing most Prow services.`;
                    } else if (item['cluster'].includes('hosted-mgmt')) {
                        description = `${description} containing the Hosted Cluster control plane.`;
                    } else if (!item['cluster'].startsWith('build')) {
                        description = `${description} used for ${item['cluster'].replace(/\d+/g, '').toUpperCase()} tests, not managed by DPTP.`;
                    } else {
                        description = `${description} that executes a growing subset of the jobs.`;
                    }
                    $('#ul_clusters')
                        .append($('<li>')
                            .append($(`<a href='https://${item['consoleHost']}/'>`).append(item['cluster']))
                            .append(`: ${description}`));
                            $('#progress').hide();
                        });
            },
            error: function (xhr) {
                $('#progress').text(`failed to load the cluster info: status ${xhr.status}`);
            },
        });
    }
});
