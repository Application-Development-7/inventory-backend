const Forecast = require('../models/forecastModel');
const Product = require('../models/productModel');
const {
  analyzeSeries,
  analyzeYearlySeries,
  generateRecommendations,
} = require('../services/forecastingService');

function numericValue(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeForecastNumbers(analysis) {
  return {
    ...analysis,
    ...(analysis.data_points !== undefined
      ? { data_points: numericValue(analysis.data_points) }
      : {}),
    ...(analysis.confidence !== undefined
      ? { confidence: numericValue(analysis.confidence) }
      : {}),
    ...(analysis.trend
      ? {
          trend: {
            ...analysis.trend,
            slope: numericValue(analysis.trend.slope),
            r2: numericValue(analysis.trend.r2),
          },
        }
      : {}),
    ...(analysis.peak_month
      ? {
          peak_month: {
            ...analysis.peak_month,
            month: numericValue(analysis.peak_month.month),
            index: numericValue(analysis.peak_month.index),
          },
        }
      : {}),
    ...(analysis.seasonal_index
      ? {
          seasonal_index: Object.fromEntries(
            Object.entries(analysis.seasonal_index).map(([month, index]) => [
              month,
              numericValue(index),
            ])
          ),
        }
      : {}),
    ...(analysis.forecast
      ? {
          forecast: {
            ...analysis.forecast,
            ...(analysis.forecast.year !== undefined
              ? { year: numericValue(analysis.forecast.year) }
              : {}),
            ...(analysis.forecast.month !== undefined
              ? { month: numericValue(analysis.forecast.month) }
              : {}),
            predicted_demand: numericValue(
              analysis.forecast.predicted_demand
            ),
            ...(analysis.forecast.seasonal_multiplier !== undefined
              ? {
                  seasonal_multiplier: numericValue(
                    analysis.forecast.seasonal_multiplier
                  ),
                }
              : {}),
          },
        }
      : {}),
    history: (analysis.history || []).map(point => ({
      ...point,
      year: numericValue(point.year),
      ...(point.month !== undefined
        ? { month: numericValue(point.month) }
        : {}),
      demand: numericValue(point.demand),
    })),
    projections: (analysis.projections || []).map(point => ({
      ...point,
      year: numericValue(point.year),
      ...(point.month !== undefined
        ? { month: numericValue(point.month) }
        : {}),
      predicted_demand: numericValue(point.predicted_demand),
      confidence: numericValue(point.confidence),
      ...(point.seasonal_multiplier !== undefined
        ? { seasonal_multiplier: numericValue(point.seasonal_multiplier) }
        : {}),
    })),
  };
}

function getView(req, res) {
  const rawView = req.query.view;
  const view = typeof rawView === 'string' ? rawView.toLowerCase() : 'monthly';
  if (!['monthly', 'yearly'].includes(view)) {
    res.status(400).json({ message: "view must be either 'monthly' or 'yearly'" });
    return null;
  }
  return view;
}

async function loadProductForecast(productId, userId, view) {
  const product = await Product.getById(productId, userId);
  if (!product) return null;

  const data =
    view === 'yearly'
      ? await Forecast.getYearlyDemand(productId, userId)
      : await Forecast.getMonthlyDemand(productId, userId, 12);
  const analysis = normalizeForecastNumbers(
    view === 'yearly'
      ? analyzeYearlySeries(data)
      : { ...analyzeSeries(data), view }
  );
  return {
    product: { id: numericValue(product.id), name: product.name },
    ...analysis,
  };
}

const csvColumns = [
  'record_type',
  'product_id',
  'product_name',
  'view',
  'status',
  'label',
  'message',
  'data_points',
  'year',
  'month',
  'demand',
  'predicted_demand',
  'confidence',
  'direction',
  'seasonal_multiplier',
];

function csvCell(value) {
  if (value === undefined || value === null) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[\s]*[=+\-@]/.test(value)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

function forecastToCsv(forecast, view) {
  const common = {
    product_id: forecast.product.id,
    product_name: forecast.product.name,
    view,
    status: forecast.status,
    label: forecast.label,
    message: forecast.message,
    data_points: forecast.data_points,
    confidence: forecast.confidence,
  };
  const records = [
    ...(forecast.history || []).map(point => ({
      ...common,
      record_type: 'history',
      year: point.year,
      month: point.month,
      demand: point.demand,
    })),
    ...(forecast.projections || []).map(point => ({
      ...common,
      record_type: 'projection',
      year: point.year,
      month: point.month,
      predicted_demand: point.predicted_demand,
      confidence: point.confidence,
      direction: point.direction,
      seasonal_multiplier: point.seasonal_multiplier,
    })),
  ];

  if (records.length === 0) {
    records.push({
      ...common,
      record_type: 'summary',
      year: forecast.forecast?.year,
      month: forecast.forecast?.month,
      predicted_demand: forecast.forecast?.predicted_demand,
    });
  }

  return [
    csvColumns.map(csvCell).join(','),
    ...records.map(record =>
      csvColumns.map(column => csvCell(record[column])).join(',')
    ),
  ].join('\r\n');
}

exports.getProductForecast = async (req, res) => {
  try {
    const view = getView(req, res);
    if (!view) return;

    const forecast = await loadProductForecast(
      req.params.productId,
      req.user.id,
      view
    );
    if (!forecast) return res.status(404).json({ message: 'Not found' });
    res.json(forecast);
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
};

exports.exportProductForecast = async (req, res) => {
  try {
    const rawProductId = req.query.productId;
    const productId =
      typeof rawProductId === 'string' ? Number(rawProductId) : NaN;
    if (!Number.isSafeInteger(productId) || productId <= 0) {
      return res.status(400).json({
        message: 'productId must be a positive integer',
      });
    }

    const view = getView(req, res);
    if (!view) return;

    const forecast = await loadProductForecast(
      String(productId),
      req.user.id,
      view
    );
    if (!forecast) return res.status(404).json({ message: 'Not found' });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="product-${productId}-forecast.csv"`
    );
    return res.status(200).send(forecastToCsv(forecast, view));
  } catch (e) {
    return res.status(500).json({ message: e.message });
  }
};

exports.getAllTrends = async (req, res) => {
  try {
    const view = getView(req, res);
    if (!view) return;

    const products = await Product.getAll(req.user.id);
    const allData =
      view === 'yearly'
        ? await Forecast.getAllYearlyDemand(req.user.id)
        : await Forecast.getAllMonthlyDemand(req.user.id, 12);

    const grouped = {};
    allData.forEach(row => {
      (grouped[row.product_id] = grouped[row.product_id] || []).push(row);
    });

    const trends = products.map(p => {
      const analysis = normalizeForecastNumbers(
        view === 'yearly'
          ? analyzeYearlySeries(grouped[p.id] || [])
          : { ...analyzeSeries(grouped[p.id] || []), view }
      );
      return {
        product_id: numericValue(p.id),
        product_name: p.name,
        quantity: numericValue(p.quantity),
        min_stock: numericValue(p.min_stock),
        ...analysis,
      };
    });

    res.json({
      trends,
      recommendations: generateRecommendations(trends),
    });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
};